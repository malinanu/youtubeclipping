package track

import (
	"context"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	"github.com/malinanu/youtubeclipping/api/internal/media"
)

func samples(n int, f func(i int) (float64, bool)) []Sample {
	s := make([]Sample, n)
	for i := range s {
		u, ok := f(i)
		s[i] = Sample{T: int64(i * 100), U: u, OK: ok}
	}
	return s
}

func span(p []media.TrackPoint) (lo, hi float64) {
	lo, hi = 1, 0
	for _, x := range p {
		lo, hi = math.Min(lo, x.U), math.Max(hi, x.U)
	}
	return
}

func TestSmoothSteadyAndJitter(t *testing.T) {
	// jitter of ±2% around 0.5 stays inside the dead zone: flat camera
	got := Smooth(samples(100, func(i int) (float64, bool) { return 0.5 + 0.02*math.Sin(float64(i)), true }))
	lo, hi := span(got)
	if hi-lo > 0.001 || len(got) > 3 {
		t.Fatalf("expected flat path, got %d points span %v-%v", len(got), lo, hi)
	}
}

func TestSmoothSpeedLimitAndHold(t *testing.T) {
	// subject jumps from 0.2 to 0.8 at 2s; then tracker loses it (ok=false, u=0)
	got := Smooth(samples(80, func(i int) (float64, bool) {
		switch {
		case i >= 60:
			return 0, false
		case i >= 20:
			return 0.8, true
		}
		return 0.2, true
	}))
	for i := 1; i < len(got); i++ {
		dt := float64(got[i].T-got[i-1].T) / 1000
		if v := math.Abs(got[i].U-got[i-1].U) / dt; v > maxSpeed+0.01 {
			t.Fatalf("pan too fast: %v widths/s between %v and %v", v, got[i-1], got[i])
		}
	}
	if end := media.TrackU(got, 7900); end < 0.75 {
		t.Fatalf("lost frames should hold the last position, got %v", end)
	}
	if start := media.TrackU(got, 0); math.Abs(start-0.2) > 0.01 {
		t.Fatalf("start %v", start)
	}
}

func TestSmoothPointCap(t *testing.T) {
	got := Smooth(samples(3000, func(i int) (float64, bool) { return 0.5 + 0.45*math.Sin(float64(i)/15), true }))
	if len(got) > maxPoints || len(got) < 2 {
		t.Fatalf("points %d", len(got))
	}
}

func TestCropXForU(t *testing.T) {
	r := media.CropWidthFraction(1080, 1920, 1920, 1080) // 9:16 from 16:9
	if math.Abs(r-0.3164) > 0.001 {
		t.Fatalf("r=%v", r)
	}
	if x := media.CropXForU(0.5, r); math.Abs(x-0.5) > 1e-9 {
		t.Fatalf("centre %v", x)
	}
	if media.CropXForU(0.05, r) != 0 || media.CropXForU(0.98, r) != 1 {
		t.Fatal("edges must clamp")
	}
}

// TestRunTracksMovingSquare needs Python with OpenCV (TRACK_TEST_PYTHON or python3).
func TestRunTracksMovingSquare(t *testing.T) {
	py := os.Getenv("TRACK_TEST_PYTHON")
	if py == "" {
		py = "python3"
	}
	if exec.Command(py, "-c", "import cv2").Run() != nil {
		t.Skip("python with cv2 not available")
	}
	if _, err := exec.LookPath("ffmpeg"); err != nil {
		t.Skip("ffmpeg not installed")
	}
	video := filepath.Join(t.TempDir(), "move.mp4")
	gen := exec.Command("ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
		"-f", "lavfi", "-i", "testsrc2=s=640x360:r=30:d=10",
		"-f", "lavfi", "-i", "color=c=red:s=40x40:r=30:d=10",
		"-filter_complex", "[0][1]overlay=x='40+50*t':y=160", "-c:v", "libx264", "-preset", "ultrafast", video)
	if out, err := gen.CombinedOutput(); err != nil {
		t.Fatalf("gen: %v %s", err, out)
	}
	var last float64
	box := Box{X: 290.0 / 640, Y: 160.0 / 360, W: 40.0 / 640, H: 40.0 / 360} // square at t=5s
	s, err := Run(context.Background(), py, video, 2000, 8000, 5000, box, func(f float64) { last = f })
	if err != nil {
		t.Fatal(err)
	}
	if last != 1 {
		t.Fatalf("progress %v", last)
	}
	for _, p := range s {
		want := (40 + 50*float64(p.T)/1000 + 20) / 640
		if math.Abs(p.U-want) > 0.03 {
			t.Fatalf("t=%d u=%v want %v", p.T, p.U, want)
		}
	}
	path := Smooth(s)
	if u := media.TrackU(path, 8000); u < 0.6 {
		t.Fatalf("camera should follow the square right, got %v", u)
	}
}

func TestFacecamRect(t *testing.T) {
	if _, err := FacecamRect(nil, 1280, 720); err != ErrNoFace {
		t.Fatal("no faces")
	}
	// Face around (180,110) 80x80 in the top-left of a 1280x720 frame, with one outlier.
	r, err := FacecamRect([][4]int{{140, 70, 80, 80}, {142, 72, 78, 78}, {900, 500, 40, 40}}, 1280, 720)
	if err != nil {
		t.Fatal(err)
	}
	if r.X < 0 || r.X > 0.1 || r.Y < 0 || r.Y > 0.1 || r.W < 0.12 || r.W > 0.22 || r.X+r.W > 1 || r.Y+r.H > 1 {
		t.Fatalf("%+v", r)
	}
}

func TestDetectFacecamNoFace(t *testing.T) {
	py := os.Getenv("TRACK_TEST_PYTHON")
	if py == "" {
		py = "python3"
	}
	if exec.Command(py, "-c", "import cv2").Run() != nil {
		t.Skip("python with cv2 not available")
	}
	if _, err := exec.LookPath("ffmpeg"); err != nil {
		t.Skip("ffmpeg not installed")
	}
	video := filepath.Join(t.TempDir(), "plain.mp4")
	if out, err := exec.Command("ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i",
		"testsrc2=s=640x360:r=10:d=4", "-c:v", "libx264", "-preset", "ultrafast", video).CombinedOutput(); err != nil {
		t.Fatalf("gen: %v %s", err, out)
	}
	if _, err := DetectFacecam(context.Background(), py, video, 0, 0); err != ErrNoFace {
		t.Fatalf("want ErrNoFace, got %v", err)
	}
}
