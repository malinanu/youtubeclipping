// Package llm uses an LLM (Claude or Gemini) to find highlight clips in a transcript.
package llm

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/anthropics/anthropic-sdk-go/v2"
	"github.com/anthropics/anthropic-sdk-go/v2/option"

	"github.com/malinanu/youtubeclipping/api/internal/media"
)

type Suggestion struct {
	StartSec float64  `json:"start"`
	EndSec   float64  `json:"end"`
	Title    string   `json:"title"`
	Hook     string   `json:"hook"`
	Reason   string   `json:"reason"`
	Score    float64  `json:"score"`
	Hashtags []string `json:"hashtags,omitempty"`
	Tags     []string `json:"tags,omitempty"`
}

const (
	ProviderClaude = "claude"
	ProviderGemini = "gemini"

	DefaultClaudeModel = "claude-opus-5-5"
	DefaultGeminiModel = "gemini-3.5-flash-lite"
)

type Options struct {
	Provider     string // claude (default) | gemini
	APIKey       string
	Model        string
	VideoTitle   string
	MinSec       int
	MaxSec       int
	Count        int
	Instructions string // optional user guidance, e.g. "focus on funny moments"
	BaseURL      string // tests only

	// WindowSec is the length of each transcript section sent to the model
	// (default 600 = 10 minutes). Sections are scanned in order and the scan
	// stops once Count clips are found.
	WindowSec int
	// OnProgress, if set, is called after each section.
	OnProgress func(Progress)
	// Stats, if set, receives scan statistics.
	Stats *Stats
}

// Progress reports a finished section of the scan.
type Progress struct {
	Window, Windows int     // 1-based index of the section just scanned, total sections
	FromSec, ToSec  float64 // section bounds
	Found           int     // clips found so far (after de-duplication)
	Skipped         int     // sections skipped so far because the provider was unavailable
}

// Stats summarises a scan.
type Stats struct {
	Scanned, Windows, Skipped int
	LastSkipErr               error
}

var schema = map[string]any{
	"type": "object",
	"properties": map[string]any{
		"clips": map[string]any{
			"type": "array",
			"items": map[string]any{
				"type": "object",
				"properties": map[string]any{
					"start":  map[string]any{"type": "number", "description": "Clip start in seconds from video start"},
					"end":    map[string]any{"type": "number", "description": "Clip end in seconds from video start"},
					"title":  map[string]any{"type": "string", "description": "Short punchy title for the short-form post (max 70 chars)"},
					"hook":   map[string]any{"type": "string", "description": "The opening line or idea that grabs attention"},
					"reason": map[string]any{"type": "string", "description": "Why this segment works as a standalone clip"},
					"score":  map[string]any{"type": "number", "description": "Virality potential 0-100"},
					"hashtags": map[string]any{"type": "array", "items": map[string]any{"type": "string"},
						"description": "2-4 relevant hashtags for YouTube Shorts, without #"},
					"tags": map[string]any{"type": "array", "items": map[string]any{"type": "string"},
						"description": "6-12 short YouTube search tags"},
				},
				"required":             []string{"start", "end", "title", "hook", "reason", "score", "hashtags", "tags"},
				"additionalProperties": false,
			},
		},
	},
	"required":             []string{"clips"},
	"additionalProperties": false,
}

const systemPrompt = `You are an expert short-form video editor who finds the best standalone moments in long videos for YouTube Shorts, TikTok and Instagram Reels.

You will receive a timestamped transcript. Pick segments that:
- Start on a strong hook (a bold claim, question, surprising fact, punchline setup, or emotional moment) - never mid-sentence.
- Are self-contained: a viewer with no context understands and enjoys it.
- End on a natural conclusion, payoff or punchline - never mid-sentence.
- Do not overlap each other.

Use the timestamps exactly as given in the transcript; start at the beginning of a line and end at the end of a line. Score honestly: reserve 80+ for moments with genuine viral potential.`

// formatTranscript renders segments as "[start-end] text" with seconds.
func formatTranscript(segs []media.Segment) string {
	var b strings.Builder
	for _, s := range segs {
		fmt.Fprintf(&b, "[%.1f-%.1f] %s\n", float64(s.Start)/1000, float64(s.End)/1000, s.Text)
	}
	return b.String()
}

// windows splits a transcript into chunks of at most maxChars so very long
// streams stay well inside the context window.
func windows(segs []media.Segment, maxChars int) [][]media.Segment {
	var out [][]media.Segment
	var cur []media.Segment
	n := 0
	for _, s := range segs {
		l := len(s.Text) + 20
		if n+l > maxChars && len(cur) > 0 {
			out = append(out, cur)
			cur, n = nil, 0
		}
		cur = append(cur, s)
		n += l
	}
	if len(cur) > 0 {
		out = append(out, cur)
	}
	return out
}

// timeWindows groups segments into consecutive sections of span ms by start
// time. Sections that would still be too large for a request are split by size.
func timeWindows(segs []media.Segment, span int64) [][]media.Segment {
	var out [][]media.Segment
	var cur []media.Segment
	var curIdx int64 = -1
	flush := func() {
		if len(cur) > 0 {
			out = append(out, windows(cur, 400_000)...)
		}
		cur = nil
	}
	for _, s := range segs {
		idx := s.Start / span
		if idx != curIdx {
			flush()
			curIdx = idx
		}
		cur = append(cur, s)
	}
	flush()
	return out
}

// completer sends one system+user prompt and returns the model's JSON text.
type completer interface {
	complete(ctx context.Context, system, user string) (string, error)
}

// newCompleter builds the provider's completer for one output shape.
func newCompleter(opt Options, spec outputSpec) (completer, error) {
	switch opt.Provider {
	case ProviderClaude, "":
		if opt.Model == "" {
			opt.Model = DefaultClaudeModel
		}
		c := newClaude(opt)
		c.spec = spec
		return c, nil
	case ProviderGemini:
		if opt.Model == "" {
			opt.Model = DefaultGeminiModel
		}
		g := newGemini(opt)
		g.spec = spec
		return g, nil
	}
	return nil, fmt.Errorf("%w: unknown AI provider %q", ErrNoAPIKey, opt.Provider)
}

// Suggest asks the configured LLM for highlight clips and snaps them to word boundaries.
func Suggest(ctx context.Context, opt Options, words []media.Word) ([]Suggestion, error) {
	if opt.Provider == "" {
		opt.Provider = ProviderClaude
	}
	if opt.APIKey == "" {
		return nil, fmt.Errorf("%w: %s", ErrNoAPIKey, providerKeyHint(opt.Provider))
	}
	if len(words) == 0 {
		return nil, errors.New("transcript is empty")
	}
	if opt.MinSec <= 0 {
		opt.MinSec = 20
	}
	if opt.MaxSec <= opt.MinSec {
		opt.MaxSec = max(opt.MinSec+10, 75)
	}
	if opt.Count <= 0 {
		opt.Count = 8
	}

	llm, err := newCompleter(opt, clipSpec)
	if err != nil {
		return nil, err
	}

	if opt.WindowSec <= 0 {
		opt.WindowSec = 600
	}
	stats := opt.Stats
	if stats == nil {
		stats = &Stats{}
	}

	segs := media.BuildSegments(words)
	wins := timeWindows(segs, int64(opt.WindowSec)*1000)
	stats.Windows = len(wins)

	var all, result []Suggestion
	for i, w := range wins {
		need := opt.Count - len(result)
		user := fmt.Sprintf("Video title: %s\n\nThis is one %d-minute section of a longer video (%s to %s). "+
			"Find up to %d clips in this section, each between %d and %d seconds long. "+
			"If nothing here works as a standalone clip, return an empty clips array.\n",
			opt.VideoTitle, max(1, opt.WindowSec/60), clock(w[0].Start), clock(w[len(w)-1].End),
			min(3, need), opt.MinSec, opt.MaxSec)
		if len(wins) == 1 {
			user = fmt.Sprintf("Video title: %s\n\nFind up to %d clips, each between %d and %d seconds long.\n",
				opt.VideoTitle, need, opt.MinSec, opt.MaxSec)
		}
		if s := strings.TrimSpace(opt.Instructions); s != "" {
			user += "Additional instructions from the editor: " + s + "\n"
		}
		user += "\n<transcript>\n" + formatTranscript(w) + "</transcript>"

		got, err := completeAndParse(ctx, llm, user)
		if err != nil {
			if ctx.Err() != nil || IsPermanent(err) {
				return nil, err
			}
			// Provider busy or a bad reply: skip this section and keep scanning.
			stats.Skipped++
			stats.LastSkipErr = err
		} else {
			all = append(all, got...)
			result = Postprocess(all, words, opt.MinSec, opt.MaxSec, opt.Count)
		}
		stats.Scanned = i + 1
		if opt.OnProgress != nil {
			opt.OnProgress(Progress{Window: i + 1, Windows: len(wins), FromSec: float64(w[0].Start) / 1000,
				ToSec: float64(w[len(w)-1].End) / 1000, Found: len(result), Skipped: stats.Skipped})
		}
		if len(result) >= opt.Count {
			break
		}
	}
	if stats.Skipped == stats.Scanned && stats.LastSkipErr != nil {
		return nil, stats.LastSkipErr
	}
	return result, nil
}

func completeAndParse(ctx context.Context, llm completer, user string) ([]Suggestion, error) {
	text, err := llm.complete(ctx, systemPrompt, user)
	if err != nil {
		return nil, err
	}
	return ParseResponse(text)
}

// clock formats ms as h:mm:ss or m:ss.
func clock(ms int64) string {
	t := ms / 1000
	if t >= 3600 {
		return fmt.Sprintf("%d:%02d:%02d", t/3600, t/60%60, t%60)
	}
	return fmt.Sprintf("%d:%02d", t/60, t%60)
}

func providerKeyHint(p string) string {
	if p == ProviderGemini {
		return "Gemini API key not configured (Settings or GEMINI_API_KEY)"
	}
	return "Anthropic API key not configured (Settings or ANTHROPIC_API_KEY)"
}

// ---------- Claude ----------

type claudeCompleter struct {
	client anthropic.Client
	model  string
	spec   outputSpec
}

func newClaude(opt Options) *claudeCompleter {
	reqOpts := []option.RequestOption{option.WithAPIKey(opt.APIKey), option.WithRequestTimeout(8 * time.Minute), option.WithMaxRetries(3)}
	if opt.BaseURL != "" {
		reqOpts = append(reqOpts, option.WithBaseURL(opt.BaseURL))
	}
	return &claudeCompleter{client: anthropic.NewClient(reqOpts...), model: opt.Model, spec: clipSpec}
}

func (c *claudeCompleter) complete(ctx context.Context, system, user string) (string, error) {
	params := anthropic.BetaMessageNewParams{
		Model:     anthropic.Model(c.model),
		MaxTokens: 16000,
		System:    []anthropic.BetaTextBlockParam{{Text: system}},
		Messages:  []anthropic.BetaMessageParam{anthropic.NewBetaUserMessage(anthropic.NewBetaTextBlock(user))},
		OutputConfig: anthropic.BetaOutputConfigParam{
			Effort: anthropic.BetaOutputConfigEffortMedium,
			Format: anthropic.BetaJSONOutputFormatParam{Schema: c.spec.schema},
		},
		// Re-serve on a fallback model if the primary declines (e.g. classifier false positive).
		Fallbacks: anthropic.BetaFallbacksParamOfDefault(),
		Betas:     []anthropic.AnthropicBeta{anthropic.AnthropicBetaServerSideFallback2026_07_01},
	}
	resp, err := c.client.Beta.Messages.New(ctx, params)
	if err != nil {
		return "", fmt.Errorf("claude: %w", err)
	}
	switch resp.StopReason {
	case anthropic.BetaStopReasonRefusal:
		return "", errors.New("Claude declined to analyse this transcript")
	case anthropic.BetaStopReasonMaxTokens:
		return "", errors.New("Claude response was truncated (max_tokens)")
	}
	var text strings.Builder
	for _, block := range resp.Content {
		if tb, ok := block.AsAny().(anthropic.BetaTextBlock); ok {
			text.WriteString(tb.Text)
		}
	}
	return text.String(), nil
}

// ErrNoAPIKey marks missing or invalid provider configuration.
var ErrNoAPIKey = errors.New("AI provider not configured")

// IsPermanent reports errors that retrying will not fix (bad key, bad model, bad request).
func IsPermanent(err error) bool {
	if errors.Is(err, ErrNoAPIKey) {
		return true
	}
	var apierr *anthropic.Error
	if errors.As(err, &apierr) {
		return permanentStatus(apierr.StatusCode)
	}
	var gerr *APIError
	if errors.As(err, &gerr) {
		return permanentStatus(gerr.StatusCode)
	}
	return false
}

func permanentStatus(c int) bool { return c >= 400 && c < 500 && c != 408 && c != 409 && c != 429 }

// ParseResponse decodes {"clips":[...]}, tolerating a markdown code fence.
func ParseResponse(s string) ([]Suggestion, error) {
	s = strings.TrimSpace(s)
	if strings.HasPrefix(s, "```") {
		s = strings.TrimPrefix(s, "```json")
		s = strings.TrimPrefix(s, "```")
		s = strings.TrimSuffix(strings.TrimSpace(s), "```")
	}
	var out struct {
		Clips []Suggestion `json:"clips"`
	}
	if err := json.Unmarshal([]byte(strings.TrimSpace(s)), &out); err != nil {
		return nil, fmt.Errorf("parse model json: %w", err)
	}
	return out.Clips, nil
}

// Postprocess snaps to word boundaries, enforces duration bounds, removes
// overlaps (keeping higher scores) and returns the top `count` by score.
func Postprocess(in []Suggestion, words []media.Word, minSec, maxSec, count int) []Suggestion {
	if len(words) == 0 {
		return nil
	}
	videoEnd := float64(words[len(words)-1].End) / 1000
	var cleaned []Suggestion
	for _, s := range in {
		if s.EndSec <= s.StartSec || s.StartSec < 0 || s.StartSec >= videoEnd {
			continue
		}
		s.StartSec = snapStart(words, s.StartSec)
		s.EndSec = snapEnd(words, s.EndSec)
		d := s.EndSec - s.StartSec
		if d < float64(minSec)*0.7 {
			continue
		}
		if d > float64(maxSec)*1.15 {
			s.EndSec = snapEnd(words, s.StartSec+float64(maxSec))
		}
		if s.Score < 0 {
			s.Score = 0
		}
		if s.Score > 100 {
			s.Score = 100
		}
		cleaned = append(cleaned, s)
	}
	sort.SliceStable(cleaned, func(i, j int) bool { return cleaned[i].Score > cleaned[j].Score })
	var picked []Suggestion
	for _, s := range cleaned {
		overlap := false
		for _, p := range picked {
			if s.StartSec < p.EndSec && p.StartSec < s.EndSec {
				overlap = true
				break
			}
		}
		if !overlap {
			picked = append(picked, s)
		}
		if len(picked) >= count {
			break
		}
	}
	sort.Slice(picked, func(i, j int) bool { return picked[i].StartSec < picked[j].StartSec })
	return picked
}

// snapStart moves to the start of the first word at or after t-0.3s.
func snapStart(words []media.Word, t float64) float64 {
	ms := int64(t*1000) - 300
	for _, w := range words {
		if w.Start >= ms {
			return float64(w.Start) / 1000
		}
	}
	return t
}

// snapEnd moves to the end of the last word ending at or before t+0.5s, plus a short tail.
func snapEnd(words []media.Word, t float64) float64 {
	ms := int64(t*1000) + 500
	best := int64(-1)
	for _, w := range words {
		if w.End <= ms {
			best = w.End
		} else {
			break
		}
	}
	if best < 0 {
		return t
	}
	return float64(best+250) / 1000
}
