package llm

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
)

// MetaInput is what the model sees when writing Shorts details for a clip.
type MetaInput struct {
	VideoTitle   string
	Channel      string
	ClipTitle    string
	Transcript   string // the clip's spoken words
	Instructions string // standing instructions from Settings
}

// Meta is a proposed set of YouTube Shorts details.
type Meta struct {
	Title       string   `json:"title"`
	Description string   `json:"description"`
	Hashtags    []string `json:"hashtags"`
	Tags        []string `json:"tags"`
}

var metaSpec = outputSpec{
	schema: map[string]any{
		"type": "object",
		"properties": map[string]any{
			"title":       map[string]any{"type": "string", "description": "Hook-first Shorts title, under 60 characters"},
			"description": map[string]any{"type": "string", "description": "2-3 short sentences and a call to action"},
			"hashtags": map[string]any{"type": "array", "items": map[string]any{"type": "string"},
				"description": "Shorts plus 2-4 relevant hashtags, without #"},
			"tags": map[string]any{"type": "array", "items": map[string]any{"type": "string"},
				"description": "8-15 YouTube search tags, short phrases"},
		},
		"required":             []string{"title", "description", "hashtags", "tags"},
		"additionalProperties": false,
	},
	hint: `

Respond with JSON only, no prose and no code fences, in exactly this shape:
{"title":"<under 60 chars>","description":"<2-3 sentences + call to action>","hashtags":["Shorts","<more, without #>"],"tags":["<search tag>"]}`,
}

const metaSystemPrompt = `You write YouTube Shorts upload details that get clicks without being clickbait.

Rules:
- Title: hook first, under 60 characters, no hashtags, no quotes around it, no ALL CAPS sentences. Use the clip's actual moment, not the stream's title.
- Description: 2-3 short sentences about what happens in this clip, then a one-line call to action (e.g. follow for more). No hashtags in the description; they go in the hashtags list.
- Hashtags: always include "Shorts", then 2-4 specific ones (game, topic, creator if relevant). No '#', no spaces.
- Tags: 8-15 short search phrases people would type (game name, mode, situation, creator). Lowercase is fine.
- Match the language of the transcript.`

// GenerateMeta asks the configured LLM for Shorts title, description,
// hashtags and tags for one clip.
func GenerateMeta(ctx context.Context, opt Options, in MetaInput) (*Meta, error) {
	if opt.APIKey == "" {
		return nil, fmt.Errorf("%w: %s", ErrNoAPIKey, providerKeyHint(opt.Provider))
	}
	if strings.TrimSpace(in.Transcript) == "" && strings.TrimSpace(in.ClipTitle) == "" {
		return nil, errors.New("this clip has no transcript text to write from; add a title first")
	}
	llm, err := newCompleter(opt, metaSpec)
	if err != nil {
		return nil, err
	}
	var b strings.Builder
	fmt.Fprintf(&b, "Source video: %s\n", in.VideoTitle)
	if in.Channel != "" {
		fmt.Fprintf(&b, "Channel: %s\n", in.Channel)
	}
	if in.ClipTitle != "" {
		fmt.Fprintf(&b, "Current clip title (may be improved): %s\n", in.ClipTitle)
	}
	if s := strings.TrimSpace(in.Instructions); s != "" {
		fmt.Fprintf(&b, "Instructions from the editor: %s\n", s)
	}
	t := in.Transcript
	if r := []rune(t); len(r) > 12000 {
		t = string(r[:12000])
	}
	fmt.Fprintf(&b, "\n<clip_transcript>\n%s\n</clip_transcript>", t)

	text, err := llm.complete(ctx, metaSystemPrompt, b.String())
	if err != nil {
		return nil, err
	}
	return parseMeta(text)
}

func parseMeta(s string) (*Meta, error) {
	s = strings.TrimSpace(s)
	s = strings.TrimPrefix(strings.TrimPrefix(s, "```json"), "```")
	s = strings.TrimSuffix(strings.TrimSpace(s), "```")
	if i, j := strings.IndexByte(s, '{'), strings.LastIndexByte(s, '}'); i >= 0 && j > i {
		s = s[i : j+1]
	}
	var m Meta
	if err := json.Unmarshal([]byte(s), &m); err != nil {
		return nil, fmt.Errorf("AI returned details in an unexpected format: %w", err)
	}
	m.Title = strings.Trim(strings.TrimSpace(m.Title), `"`)
	if r := []rune(m.Title); len(r) > 100 {
		m.Title = string(r[:100])
	}
	m.Description = strings.TrimSpace(m.Description)
	if m.Title == "" && m.Description == "" {
		return nil, errors.New("AI returned empty details — try again or check your AI model in Settings")
	}
	if m.Hashtags == nil {
		m.Hashtags = []string{}
	}
	if m.Tags == nil {
		m.Tags = []string{}
	}
	return &m, nil
}
