package store_test

import (
	"context"
	"os"
	"testing"
	"time"

	"github.com/malinanu/youtubeclipping/api/internal/db"
	"github.com/malinanu/youtubeclipping/api/internal/store"
)

// TestPublishFlowDB runs against a real database when CF_TEST_DATABASE_URL is
// set (e.g. postgres://cf:pw@localhost:55432/cf). It applies all migrations as
// a non-superuser and exercises clips + publications.
func TestPublishFlowDB(t *testing.T) {
	url := os.Getenv("CF_TEST_DATABASE_URL")
	if url == "" {
		t.Skip("CF_TEST_DATABASE_URL not set")
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	pool, err := db.Open(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	if err := db.Migrate(pool); err != nil {
		t.Fatal(err)
	}
	st := store.New(pool)
	v, err := st.CreateVideo(ctx, "https://www.twitch.tv/videos/1", "twitch")
	if err != nil {
		t.Fatal(err)
	}
	meta := store.ClipMeta{Hashtags: []string{"Shorts"}, Tags: []string{"gta 6"}, Visibility: "unlisted", Category: "20"}
	a, err := st.CreateClip(ctx, v.ID, store.ClipInput{StartMs: 0, EndMs: 30000, Title: "A", Aspect: "9:16", Meta: meta})
	if err != nil {
		t.Fatal(err)
	}
	if a.Meta.Visibility != "unlisted" || len(a.Meta.Tags) != 1 || len(a.CropTrack) != 0 {
		t.Fatalf("clip meta round-trip: %+v", a.Meta)
	}
	b, err := st.CreateClip(ctx, v.ID, store.ClipInput{StartMs: 40000, EndMs: 70000, Title: "B", Aspect: "9:16"})
	if err != nil {
		t.Fatal(err)
	}
	when := time.Now().Add(time.Hour).UTC()
	p1, err := st.CreatePublication(ctx, &store.Publication{ClipID: a.ID, Integrations: []byte(`[]`), Content: "x", Status: "waiting", Draft: true, ScheduledAt: &when})
	if err != nil {
		t.Fatal(err)
	}
	if p1.Status != "waiting" || !p1.Draft {
		t.Fatalf("created %+v", p1)
	}
	if _, err := st.CreatePublication(ctx, &store.Publication{ClipID: b.ID, Integrations: []byte(`[]`), Content: "y"}); err != nil {
		t.Fatal(err)
	}
	w, err := st.WaitingPublications(ctx, a.ID)
	if err != nil || len(w) != 1 || w[0].ID != p1.ID || w[0].VideoID != v.ID || !w[0].Draft {
		t.Fatalf("waiting %v %+v", err, w)
	}
	if err := st.SetPublicationStatus(ctx, p1.ID, "queued", ""); err != nil {
		t.Fatal(err)
	}
	if err := st.SetPublicationResult(ctx, p1.ID, "sent", []byte(`[]`), ""); err != nil {
		t.Fatal(err)
	}
	states, err := st.VideoPublishStates(ctx, v.ID)
	if err != nil || len(states) != 2 {
		t.Fatalf("states %v %+v", err, states)
	}
	for _, s := range states {
		switch s.ClipID {
		case a.ID:
			if s.Status != "sent" || !s.Sent || s.ScheduledAt == nil {
				t.Fatalf("a: %+v", s)
			}
		case b.ID:
			if s.Status != "queued" || s.Sent {
				t.Fatalf("b: %+v", s)
			}
		}
	}
	set, _ := st.GetSettings(ctx)
	set.PublishTargets = []store.PublishTarget{{IntegrationID: "yt", Identifier: "youtube", Name: "Ch"}}
	set.PublishSpacingMin = 180
	if err := st.SaveSettings(ctx, set); err != nil {
		t.Fatal(err)
	}
	got, _ := st.GetSettings(ctx)
	if len(got.PublishTargets) != 1 || got.PublishSpacingMin != 180 {
		t.Fatalf("settings %+v", got)
	}
}
