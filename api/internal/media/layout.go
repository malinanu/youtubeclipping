package media

import "math"

// Rect is a normalized (0..1) rectangle on the source frame.
type Rect struct {
	X float64 `json:"x"`
	Y float64 `json:"y"`
	W float64 `json:"w"`
	H float64 `json:"h"`
}

// Headline is text drawn on the boundary between the two parts of a stack layout.
type Headline struct {
	Enabled bool   `json:"enabled"`
	Text    string `json:"text"` // empty = use the clip title
}

// ClipLayout describes how a vertical clip is composed.
//   - "single": one cover crop of the source (CropX / subject tracking).
//   - "stack":  the Cam region on top, the Game region below (facecam + gameplay).
//
// Mirrors web/lib/framing.ts.
type ClipLayout struct {
	Mode     string   `json:"mode"`
	Cam      Rect     `json:"cam"`
	Game     Rect     `json:"game"`
	Split    float64  `json:"split"` // share of the output height for the cam part
	Headline Headline `json:"headline"`
}

const (
	DefaultSplit = 0.38
	minSplit     = 0.2
	maxSplit     = 0.65
	minRect      = 0.05
)

// IsStack reports whether the layout stacks facecam over gameplay.
func (l *ClipLayout) IsStack() bool { return l != nil && l.Mode == "stack" }

// DefaultClipLayout returns a reasonable starting stack layout: a facecam box in
// the top-left corner and the full frame as gameplay.
func DefaultClipLayout() ClipLayout {
	return ClipLayout{Mode: "stack", Cam: Rect{X: 0, Y: 0, W: 0.28, H: 0.36}, Game: Rect{X: 0, Y: 0, W: 1, H: 1},
		Split: DefaultSplit, Headline: Headline{Enabled: true}}
}

// Normalize clamps the layout into a valid state in place. An empty or
// unknown mode becomes "single".
func (l *ClipLayout) Normalize() {
	if l.Mode != "stack" {
		*l = ClipLayout{Mode: "single"}
		return
	}
	l.Cam = l.Cam.clamped()
	l.Game = l.Game.clamped()
	if l.Split == 0 || math.IsNaN(l.Split) {
		l.Split = DefaultSplit
	}
	l.Split = math.Min(maxSplit, math.Max(minSplit, l.Split))
	if r := []rune(l.Headline.Text); len(r) > 120 {
		l.Headline.Text = string(r[:120])
	}
}

func (r Rect) clamped() Rect {
	c := func(v float64) float64 {
		if math.IsNaN(v) {
			return 0
		}
		return math.Min(1, math.Max(0, v))
	}
	r.X, r.Y = c(r.X), c(r.Y)
	r.W = math.Max(minRect, c(r.W))
	r.H = math.Max(minRect, c(r.H))
	if r.X+r.W > 1 {
		r.X = 1 - r.W
	}
	if r.Y+r.H > 1 {
		r.Y = 1 - r.H
	}
	return r
}

// StackHeights splits an output height into the top (cam) and bottom (game)
// band heights, both even for yuv420p.
func StackHeights(outH int, split float64) (top, bottom int) {
	top = int(math.Round(float64(outH)*split/2)) * 2
	return top, outH - top
}
