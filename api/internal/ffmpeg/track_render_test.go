package ffmpeg

import (
	"context"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func TestCropXExpr(t *testing.T) {
	o := RenderOptions{SrcW: 1920, SrcH: 1080, Track: []TrackKey{{0, 0.3}, {2, 0.3}, {4, 0.7}}}
	got := cropXExpr(o, 1080, 1920, 0.5)
	if !strings.HasPrefix(got, `clip(`) || strings.Count(got, "+(") != 1 || strings.Contains(got, ",0") && !strings.Contains(got, `\,0`) {
		t.Fatalf("expr %s", got)
	}
	if cropXExpr(RenderOptions{}, 1080, 1920, 0.25) != "0.2500" {
		t.Fatal("fixed crop")
	}
	// 16:9 output from 16:9 source: nothing to pan
	if cropXExpr(o, 1920, 1080, 0.5) != "0.5000" {
		t.Fatal("no-crop aspect")
	}
}

// redCentroidX returns the mean x of strongly red pixels in a 1080x1920 frame at sec.
func redCentroidX(t *testing.T, file string, sec float64) float64 {
	t.Helper()
	out, err := exec.Command("ffmpeg", "-hide_banner", "-loglevel", "error", "-ss", ff(sec), "-i", file,
		"-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-").Output()
	if err != nil {
		t.Fatal(err)
	}
	const w = 1080
	var sum, n float64
	for i := 0; i+2 < len(out); i += 3 {
		if out[i] > 200 && out[i+1] < 60 && out[i+2] < 60 {
			sum += float64((i / 3) % w)
			n++
		}
	}
	if n == 0 {
		t.Fatalf("no red pixels at %vs", sec)
	}
	return sum / n
}

func TestRenderFollowsTrack(t *testing.T) {
	if _, err := exec.LookPath("ffmpeg"); err != nil {
		t.Skip("ffmpeg not installed")
	}
	dir := t.TempDir()
	src := filepath.Join(dir, "src.mp4")
	// a red square moving from x=200 to x=1000 (of 1280) over 4s
	gen := exec.Command("ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
		"-f", "lavfi", "-i", "color=c=gray:s=1280x720:r=30:d=4",
		"-f", "lavfi", "-i", "color=c=red:s=60x60:r=30:d=4",
		"-f", "lavfi", "-i", "sine=d=4",
		"-filter_complex", "[0][1]overlay=x='200+200*t':y=330", "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", "-shortest", src)
	if out, err := gen.CombinedOutput(); err != nil {
		t.Fatalf("gen: %v %s", err, out)
	}
	u := func(sec float64) float64 { return (200 + 200*sec + 30) / 1280 }
	r := &Runner{FFmpeg: "ffmpeg", FFprobe: "ffprobe"}
	out := filepath.Join(dir, "out.mp4")
	err := r.Render(context.Background(), RenderOptions{
		Inputs: []Input{{Path: src}}, DurSec: 4, Aspect: "9:16", CropX: 0.5, Output: out, Preset: "ultrafast",
		SrcW: 1280, SrcH: 720, Track: []TrackKey{{0, u(0)}, {2, u(2)}, {4, u(4)}},
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	for _, sec := range []float64{0.5, 2, 3.5} {
		if x := redCentroidX(t, out, sec); x < 400 || x > 680 {
			t.Fatalf("at %vs the subject is at x=%v, want near the centre (540)", sec, x)
		}
	}
}
