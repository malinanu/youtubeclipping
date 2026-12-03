package llm

import "testing"

func TestParseMeta(t *testing.T) {
	m, err := parseMeta(`{"title":"Clutch ending","description":"Wild final circle! Follow for more.","hashtags":["Shorts","Gaming"],"tags":["gaming","clutch"]}`)
	if err != nil {
		t.Fatalf("expected valid meta, got %v", err)
	}
	if m.Title != "Clutch ending" || m.Description == "" {
		t.Fatalf("unexpected meta: %+v", m)
	}

	if _, err := parseMeta(`{"title":"","description":"  "}`); err == nil {
		t.Fatal("expected error when both title and description are empty")
	}
}
