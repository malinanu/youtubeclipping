package httpapi

import (
	"testing"
	"time"

	"github.com/malinanu/youtubeclipping/api/internal/store"
)

func TestScheduleAt(t *testing.T) {
	now := time.Date(2026, 11, 29, 10, 0, 0, 0, time.UTC)
	if scheduleAt(nil, 0, 3, now) != nil {
		t.Fatal("no start, no spacing: post now")
	}
	if scheduleAt(nil, time.Hour, 0, now) != nil {
		t.Fatal("first post goes now")
	}
	if got := scheduleAt(nil, time.Hour, 2, now); got == nil || !got.Equal(now.Add(2*time.Hour)) {
		t.Fatalf("spaced: %v", got)
	}
	start := now.Add(24 * time.Hour)
	if got := scheduleAt(&start, 3*time.Hour, 0, now); got == nil || !got.Equal(start) {
		t.Fatalf("start: %v", got)
	}
	if got := scheduleAt(&start, 3*time.Hour, 2, now); got == nil || !got.Equal(start.Add(6*time.Hour)) {
		t.Fatalf("start+spacing: %v", got)
	}
	past := now.Add(-time.Hour)
	if got := scheduleAt(&past, time.Hour, 1, now); got == nil || !got.Equal(now.Add(time.Hour)) {
		t.Fatalf("past start counts from now: %v", got)
	}
}

func TestPostText(t *testing.T) {
	cl := &store.Clip{Title: "T", Description: " Big moment. ", Meta: store.ClipMeta{Hashtags: []string{"Shorts", "GTA6"}}}
	if got := postText(cl); got != "Big moment.\n\n#Shorts #GTA6" {
		t.Fatalf("%q", got)
	}
	if got := postText(&store.Clip{Title: "Only title"}); got != "Only title" {
		t.Fatalf("%q", got)
	}
}
