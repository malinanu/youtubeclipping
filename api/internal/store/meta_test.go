package store

import (
	"strings"
	"testing"
)

func TestClipMetaNormalize(t *testing.T) {
	m := ClipMeta{Hashtags: []string{"#Shorts", " shorts ", "#DMZ  Gaming", "", "##cod"}, Tags: []string{" call of duty ", "dmz", "DMZ", "warzone,dmz"}}
	if err := m.Normalize(); err != nil {
		t.Fatal(err)
	}
	if strings.Join(m.Hashtags, "|") != "Shorts|DMZGaming|cod" {
		t.Fatalf("hashtags %q", m.Hashtags)
	}
	if strings.Join(m.Tags, "|") != "call of duty|dmz|warzone dmz" {
		t.Fatalf("tags %q", m.Tags)
	}
	if m.Visibility != "public" || m.Category != "20" {
		t.Fatalf("defaults %+v", m)
	}
	if (&ClipMeta{Visibility: "friends"}).Normalize() == nil {
		t.Fatal("bad visibility accepted")
	}
	many := ClipMeta{}
	for i := 0; i < 16; i++ {
		many.Hashtags = append(many.Hashtags, strings.Repeat("a", i+1))
	}
	if err := many.Normalize(); err == nil || !strings.Contains(err.Error(), "15") {
		t.Fatalf("too many hashtags: %v", err)
	}
	long := ClipMeta{Tags: []string{strings.Repeat("x", 90), strings.Repeat("y", 90), strings.Repeat("z", 90), strings.Repeat("w", 90), strings.Repeat("v", 90), strings.Repeat("u", 90)}}
	if err := long.Normalize(); err == nil || !strings.Contains(err.Error(), "500") {
		t.Fatalf("tag total: %v", err)
	}
}

func TestValidateTextAndUploadText(t *testing.T) {
	if ValidateText(strings.Repeat("é", 100), "") != nil {
		t.Fatal("100 runes must be allowed")
	}
	if err := ValidateText(strings.Repeat("a", 101), ""); err == nil || !strings.Contains(err.Error(), "101") {
		t.Fatalf("long title: %v", err)
	}
	if ValidateText("a <b>", "") == nil {
		t.Fatal("angle brackets")
	}
	out := UploadText("Clutch 1v4", "Insane ending.", ClipMeta{Hashtags: []string{"Shorts", "DMZ"}, Tags: []string{"dmz", "cod"}, Visibility: "public", Category: "20"})
	for _, want := range []string{"TITLE\nClutch 1v4", "Insane ending.\n\n#Shorts #DMZ", "TAGS\ndmz, cod", "Gaming (20)", "MADE FOR KIDS\nno"} {
		if !strings.Contains(out, want) {
			t.Fatalf("missing %q in\n%s", want, out)
		}
	}
}
