package media

import "testing"

func TestClipLayoutNormalize(t *testing.T) {
	l := ClipLayout{Mode: "weird", Split: 0.5}
	l.Normalize()
	if l.Mode != "single" || l.Split != 0 {
		t.Fatalf("%+v", l)
	}
	l = ClipLayout{Mode: "stack", Cam: Rect{X: 0.9, Y: -1, W: 0.5, H: 0}, Game: Rect{X: 0, Y: 0, W: 2, H: 1}, Split: 0.9}
	l.Normalize()
	if l.Cam.X != 0.5 || l.Cam.Y != 0 || l.Cam.H < 0.05 || l.Game.W != 1 || l.Split != 0.65 {
		t.Fatalf("%+v", l)
	}
	if top, bot := StackHeights(1920, 0.38); top%2 != 0 || top+bot != 1920 || top != 730 {
		t.Fatalf("%d %d", top, bot)
	}
}
