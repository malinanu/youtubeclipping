package track

import (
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

	"github.com/malinanu/youtubeclipping/api/internal/media"
)

//go:embed faces.py
var facesScript []byte

// ErrNoFace means no face was found in the sampled frames.
var ErrNoFace = errors.New("no face found in this part of the video; mark the facecam box by hand")

// DetectFacecam samples frames of video in [startMs, endMs] (0 = whole video)
// and proposes a facecam rectangle around the most consistently found face.
func DetectFacecam(ctx context.Context, python, video string, startMs, endMs int64) (media.Rect, error) {
	if _, err := exec.LookPath(python); err != nil {
		return media.Rect{}, ErrNotInstalled
	}
	dir, err := os.MkdirTemp("", "faces-")
	if err != nil {
		return media.Rect{}, err
	}
	defer os.RemoveAll(dir)
	py := filepath.Join(dir, "faces.py")
	if err := os.WriteFile(py, facesScript, 0o644); err != nil {
		return media.Rect{}, err
	}
	out, err := exec.CommandContext(ctx, python, "-I", py, "--video", video,
		"--start", fmt.Sprintf("%.3f", float64(startMs)/1000), "--end", fmt.Sprintf("%.3f", float64(endMs)/1000)).Output()
	var res struct {
		W, H  int
		Faces [][4]int
		Error string
	}
	if jerr := json.Unmarshal(bytes.TrimSpace(lastLine(out)), &res); jerr != nil {
		if err != nil {
			return media.Rect{}, fmt.Errorf("face detection: %w", err)
		}
		return media.Rect{}, fmt.Errorf("face detection: %w", jerr)
	}
	if res.Error == "opencv not installed" {
		return media.Rect{}, ErrNotInstalled
	}
	if res.Error != "" {
		return media.Rect{}, errors.New("face detection: " + res.Error)
	}
	return FacecamRect(res.Faces, res.W, res.H)
}

func lastLine(b []byte) []byte {
	b = bytes.TrimSpace(b)
	if i := bytes.LastIndexByte(b, '\n'); i >= 0 {
		return b[i+1:]
	}
	return b
}

// FacecamRect turns per-frame face boxes (pixels) into a normalized facecam
// rectangle: the median face, widened to a typical webcam framing
// (about 2.6× the face width, 4:3-ish), clamped to the frame.
func FacecamRect(faces [][4]int, fw, fh int) (media.Rect, error) {
	if len(faces) == 0 || fw <= 0 || fh <= 0 {
		return media.Rect{}, ErrNoFace
	}
	med := func(i int) float64 {
		v := make([]float64, len(faces))
		for k, f := range faces {
			v[k] = float64(f[i])
		}
		sort.Float64s(v)
		return v[len(v)/2]
	}
	x, y, w, h := med(0), med(1), med(2), med(3)
	cx, cy := x+w/2, y+h/2
	bw := w * 2.6
	bh := math.Max(h*2.4, bw*0.75)
	cy += h * 0.35 // include shoulders below the face
	r := media.Rect{X: (cx - bw/2) / float64(fw), Y: (cy - bh/2) / float64(fh), W: bw / float64(fw), H: bh / float64(fh)}
	l := media.ClipLayout{Mode: "stack", Cam: r, Game: media.Rect{W: 1, H: 1}}
	l.Normalize()
	return l.Cam, nil
}
