// Package track follows a subject through a clip (OpenCV via the worker's
// Python) and turns the raw positions into a smooth virtual-camera path.
package track

import (
	"bufio"
	"bytes"
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"

	"github.com/malinanu/youtubeclipping/api/internal/media"
)

//go:embed track.py
var script []byte

// Box is a normalised (0..1) rectangle on the source frame.
type Box struct {
	X float64 `json:"x"`
	Y float64 `json:"y"`
	W float64 `json:"w"`
	H float64 `json:"h"`
}

// Valid reports whether the box lies inside the frame and is not tiny.
func (b Box) Valid() bool {
	return b.X >= 0 && b.Y >= 0 && b.W >= 0.01 && b.H >= 0.01 && b.X+b.W <= 1.0001 && b.Y+b.H <= 1.0001
}

// Sample is one raw tracker position.
type Sample struct {
	T  int64   `json:"t"`
	U  float64 `json:"u"`
	OK bool    `json:"ok"`
}

// ErrNotInstalled means the tracker's Python/OpenCV is missing.
var ErrNotInstalled = errors.New("subject tracking is not installed in this image (needs Python with OpenCV)")

// ErrLost means the tracker lost the subject for most of the clip.
var ErrLost = errors.New("lost the subject for most of the clip; draw a tighter box on a frame where it is clearly visible")

// Run tracks box (drawn at atMs) through [startMs, endMs] of video.
func Run(ctx context.Context, python, video string, startMs, endMs, atMs int64, box Box, onProgress func(float64)) ([]Sample, error) {
	if _, err := exec.LookPath(python); err != nil {
		return nil, ErrNotInstalled
	}
	dir, err := os.MkdirTemp("", "track-")
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(dir)
	py := filepath.Join(dir, "track.py")
	if err := os.WriteFile(py, script, 0o644); err != nil {
		return nil, err
	}
	sec := func(ms int64) string { return fmt.Sprintf("%.3f", float64(ms)/1000) }
	cmd := exec.CommandContext(ctx, python, "-I", py, "--video", video,
		"--start", sec(startMs), "--end", sec(endMs), "--at", sec(atMs),
		"--box", fmt.Sprintf("%.5f,%.5f,%.5f,%.5f", box.X, box.Y, box.W, box.H))
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	out, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	var pts []Sample
	var scriptErr string
	sc := bufio.NewScanner(out)
	sc.Buffer(make([]byte, 64<<10), 16<<20)
	for sc.Scan() {
		var m struct {
			Progress *float64 `json:"progress"`
			Points   []Sample `json:"points"`
			Error    string   `json:"error"`
		}
		if json.Unmarshal(sc.Bytes(), &m) != nil {
			continue
		}
		switch {
		case m.Error != "":
			scriptErr = m.Error
		case m.Points != nil:
			pts = m.Points
		case m.Progress != nil && onProgress != nil:
			onProgress(*m.Progress)
		}
	}
	werr := cmd.Wait()
	if scriptErr == "opencv not installed" {
		return nil, ErrNotInstalled
	}
	if scriptErr != "" {
		return nil, fmt.Errorf("tracker: %s", scriptErr)
	}
	if werr != nil {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		return nil, fmt.Errorf("tracker: %w: %s", werr, tail(stderr.String(), 600))
	}
	if len(pts) == 0 {
		return nil, errors.New("tracker returned no positions")
	}
	ok := 0
	for _, p := range pts {
		if p.OK {
			ok++
		}
	}
	if float64(ok) < 0.3*float64(len(pts)) {
		return nil, ErrLost
	}
	return pts, nil
}

// Smoothing parameters for the virtual camera.
const (
	deadZone   = 0.04  // ignore subject moves smaller than this (fraction of width)
	maxSpeed   = 0.35  // max camera pan, widths per second
	emaAlpha   = 0.35  // light easing per step
	resampleMs = 200   // output spacing before simplification
	rdpEps     = 0.004 // simplification tolerance
	maxPoints  = 80
)

// Smooth turns raw samples into a calm camera path: lost frames hold the last
// good position, outliers are removed (median of 5), small moves are ignored
// (dead zone), pans are speed-limited and eased, and the result is simplified.
func Smooth(samples []Sample) []media.TrackPoint {
	if len(samples) == 0 {
		return nil
	}
	s := append([]Sample(nil), samples...)
	sort.Slice(s, func(i, j int) bool { return s[i].T < s[j].T })

	// 1) hold through lost frames
	first := -1
	for i, p := range s {
		if p.OK {
			first = i
			break
		}
	}
	if first < 0 {
		return nil
	}
	last := s[first].U
	raw := make([]float64, len(s))
	for i, p := range s {
		if p.OK {
			last = p.U
		}
		if i < first {
			raw[i] = s[first].U
		} else {
			raw[i] = last
		}
	}
	// 2) median of 5
	med := make([]float64, len(raw))
	for i := range raw {
		lo, hi := max(0, i-2), min(len(raw), i+3)
		w := append([]float64(nil), raw[lo:hi]...)
		sort.Float64s(w)
		med[i] = w[len(w)/2]
	}
	// 3-5) dead zone, speed limit, easing
	cam := make([]float64, len(med))
	cam[0] = med[0]
	target := med[0]
	for i := 1; i < len(med); i++ {
		if math.Abs(med[i]-target) > deadZone {
			target = med[i]
		}
		dt := float64(s[i].T-s[i-1].T) / 1000
		step := emaAlpha * (target - cam[i-1])
		limit := maxSpeed * dt
		step = math.Max(-limit, math.Min(limit, step))
		cam[i] = cam[i-1] + step
	}
	// 6) resample
	var pts []media.TrackPoint
	for t := s[0].T; t <= s[len(s)-1].T; t += resampleMs {
		pts = append(pts, media.TrackPoint{T: t, U: interp(s, cam, t)})
	}
	if end := s[len(s)-1].T; pts[len(pts)-1].T != end {
		pts = append(pts, media.TrackPoint{T: end, U: cam[len(cam)-1]})
	}
	// 7) simplify
	eps := rdpEps
	out := rdp(pts, eps)
	for len(out) > maxPoints {
		eps *= 1.5
		out = rdp(pts, eps)
	}
	for i := range out {
		out[i].U = math.Round(out[i].U*10000) / 10000
	}
	return out
}

func interp(s []Sample, v []float64, t int64) float64 {
	i := sort.Search(len(s), func(i int) bool { return s[i].T >= t })
	if i == 0 {
		return v[0]
	}
	if i >= len(s) {
		return v[len(v)-1]
	}
	a, b := s[i-1], s[i]
	if b.T == a.T {
		return v[i]
	}
	return v[i-1] + (v[i]-v[i-1])*float64(t-a.T)/float64(b.T-a.T)
}

// rdp is Ramer–Douglas–Peucker on (t, u) with u-distance tolerance.
func rdp(p []media.TrackPoint, eps float64) []media.TrackPoint {
	if len(p) < 3 {
		return append([]media.TrackPoint(nil), p...)
	}
	a, b := p[0], p[len(p)-1]
	idx, dmax := -1, 0.0
	for i := 1; i < len(p)-1; i++ {
		var lineU float64
		if b.T == a.T {
			lineU = a.U
		} else {
			lineU = a.U + (b.U-a.U)*float64(p[i].T-a.T)/float64(b.T-a.T)
		}
		if d := math.Abs(p[i].U - lineU); d > dmax {
			idx, dmax = i, d
		}
	}
	if dmax <= eps {
		return []media.TrackPoint{a, b}
	}
	left := rdp(p[:idx+1], eps)
	right := rdp(p[idx:], eps)
	return append(left[:len(left)-1], right...)
}

func tail(s string, n int) string {
	s = strings.TrimSpace(s)
	if len(s) > n {
		return "…" + s[len(s)-n:]
	}
	return s
}
