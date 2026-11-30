package ffmpeg

import (
	"context"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/malinanu/youtubeclipping/api/internal/media"
)

func stackLayout() *media.ClipLayout {
	l := media.ClipLayout{Mode: "stack", Cam: media.Rect{X: 0, Y: 0, W: 0.25, H: 0.3}, Game: media.Rect{X: 0.25, Y: 0, W: 0.75, H: 1}, Split: 0.4}
	l.Normalize()
	return &l
}

func TestStackFilterAndArgs(t *testing.T) {
	o := RenderOptions{Aspect: "9:16", Layout: stackLayout(), ASSPath: "/tmp/a:b.ass", Output: "o.mp4", DurSec: 5, Inputs: []Input{{Path: "in.mp4"}}}
	f := StackFilter(o)
	for _, want := range []string{"[0:v]split=2[cam][game]", "crop=w=iw*0.2500:h=ih*0.3000:x=iw*0.0000:y=ih*0.0000",
		"scale=w=1080:h=768", "crop=w=1080:h=1152", "vstack=inputs=2", `subtitles=filename=/tmp/a\\:b.ass`, "[v]"} {
		if !strings.Contains(f, want) {
			t.Fatalf("missing %q in %s", want, f)
		}
	}
	args := strings.Join((&Runner{}).RenderArgs(o), " ")
	if !strings.Contains(args, "-filter_complex") || !strings.Contains(args, "-map [v]") || strings.Contains(args, " -vf ") || strings.Contains(args, "-map 0:v:0") {
		t.Fatalf("args: %s", args)
	}
	o.Aspect = "16:9" // landscape never stacks
	if args := strings.Join((&Runner{}).RenderArgs(o), " "); strings.Contains(args, "-filter_complex") {
		t.Fatalf("16:9 should render single: %s", args)
	}
}

// meanRGB returns the average colour of rows [y0,y1) of a 1080-wide rgb24 frame.
func meanRGB(frame []byte, y0, y1 int) (r, g, b float64) {
	n := 0.0
	for y := y0; y < y1; y++ {
		for x := 0; x < 1080; x += 4 {
			i := (y*1080 + x) * 3
			r += float64(frame[i])
			g += float64(frame[i+1])
			b += float64(frame[i+2])
			n++
		}
	}
	return r / n, g / n, b / n
}

func TestRenderStackLayout(t *testing.T) {
	if _, err := exec.LookPath("ffmpeg"); err != nil {
		t.Skip("ffmpeg not installed")
	}
	dir := t.TempDir()
	src := filepath.Join(dir, "src.mp4")
	// Blue gameplay with a red "facecam" in the top-left 25% x 30%.
	gen := exec.Command("ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
		"-f", "lavfi", "-i", "color=c=blue:s=1280x720:r=30:d=3",
		"-f", "lavfi", "-i", "color=c=red:s=320x216:r=30:d=3",
		"-f", "lavfi", "-i", "sine=d=3",
		"-filter_complex", "[0][1]overlay=x=0:y=0", "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", "-shortest", src)
	if out, err := gen.CombinedOutput(); err != nil {
		t.Fatalf("gen: %v %s", err, out)
	}
	r := &Runner{FFmpeg: "ffmpeg", FFprobe: "ffprobe"}
	out := filepath.Join(dir, "out.mp4")
	if err := r.Render(context.Background(), RenderOptions{Inputs: []Input{{Path: src}}, DurSec: 2, Aspect: "9:16",
		Output: out, Preset: "ultrafast", Layout: stackLayout()}, nil); err != nil {
		t.Fatal(err)
	}
	pr, err := r.Probe(context.Background(), out)
	if err != nil || pr.Width != 1080 || pr.Height != 1920 || !pr.HasAudio {
		t.Fatalf("probe %+v %v", pr, err)
	}
	frame, err := exec.Command("ffmpeg", "-hide_banner", "-loglevel", "error", "-ss", "1", "-i", out,
		"-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-").Output()
	if err != nil {
		t.Fatal(err)
	}
	top, _ := media.StackHeights(1920, 0.4)
	if r, _, b := meanRGB(frame, 50, top-50); r < 180 || b > 80 {
		t.Fatalf("top band should be the red cam, got r=%.0f b=%.0f", r, b)
	}
	if r, _, b := meanRGB(frame, top+50, 1870); b < 180 || r > 80 {
		t.Fatalf("bottom band should be blue gameplay, got r=%.0f b=%.0f", r, b)
	}
}
