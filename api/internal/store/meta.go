package store

import (
	"errors"
	"fmt"
	"strings"
	"unicode"
	"unicode/utf8"
)

// YouTube limits.
const (
	MaxTitleRunes       = 100
	MaxDescriptionRunes = 5000
	MaxTagsTotal        = 500
	MaxTagRunes         = 100
	MaxHashtags         = 15
)

// ClipMeta is the per-clip YouTube Shorts upload information that is not
// part of the video itself. Title and description live on the clip.
type ClipMeta struct {
	Hashtags    []string `json:"hashtags"`    // without '#'
	Tags        []string `json:"tags"`        // YouTube search tags
	Visibility  string   `json:"visibility"`  // public | unlisted | private
	Category    string   `json:"category"`    // YouTube category id ("20" = Gaming)
	MadeForKids bool     `json:"madeForKids"` // self-declared made for kids
}

// Empty reports whether no Shorts details were provided.
func (m ClipMeta) Empty() bool {
	return len(m.Hashtags) == 0 && len(m.Tags) == 0 && m.Visibility == "" && m.Category == ""
}

// Normalize cleans the metadata in place: hashtags lose '#' and spaces and are
// de-duplicated, tags are trimmed and de-duplicated, defaults are applied, and
// YouTube limits are enforced with errors that say how to fix them.
func (m *ClipMeta) Normalize() error {
	m.Hashtags = cleanList(m.Hashtags, func(s string) string {
		s = strings.TrimLeft(strings.TrimSpace(s), "#＃")
		return strings.Map(func(r rune) rune {
			if unicode.IsSpace(r) || r == '#' || r == ',' {
				return -1
			}
			return r
		}, s)
	})
	if len(m.Hashtags) > MaxHashtags {
		return fmt.Errorf("use at most %d hashtags (YouTube ignores them all past 60; 3–5 work best)", MaxHashtags)
	}
	m.Tags = cleanList(m.Tags, func(s string) string {
		return strings.Join(strings.Fields(strings.ReplaceAll(s, ",", " ")), " ")
	})
	total := 0
	for _, t := range m.Tags {
		n := utf8.RuneCountInString(t)
		if n > MaxTagRunes {
			return fmt.Errorf("tag %q is too long (max %d characters)", trimRunes(t, 30), MaxTagRunes)
		}
		total += n
		if strings.ContainsRune(t, ' ') {
			total += 2 // YouTube counts quotes around multi-word tags
		}
	}
	if len(m.Tags) > 1 {
		total += len(m.Tags) - 1 // separators
	}
	if total > MaxTagsTotal {
		return fmt.Errorf("tags are %d characters in total; YouTube allows %d, remove a few", total, MaxTagsTotal)
	}
	switch m.Visibility {
	case "public", "unlisted", "private":
	case "":
		m.Visibility = "public"
	default:
		return errors.New("visibility must be public, unlisted or private")
	}
	if m.Category == "" {
		m.Category = "20"
	}
	for _, r := range m.Category {
		if r < '0' || r > '9' {
			return errors.New("invalid YouTube category")
		}
	}
	return nil
}

// ValidateText checks the Shorts title and description limits.
func ValidateText(title, description string) error {
	if n := utf8.RuneCountInString(title); n > MaxTitleRunes {
		return fmt.Errorf("title is %d characters; YouTube allows %d, shorten it", n, MaxTitleRunes)
	}
	if n := utf8.RuneCountInString(description); n > MaxDescriptionRunes {
		return fmt.Errorf("description is %d characters; YouTube allows %d, shorten it", n, MaxDescriptionRunes)
	}
	if strings.ContainsAny(title, "<>") {
		return errors.New("YouTube titles can't contain < or >")
	}
	return nil
}

// HashtagLine renders hashtags as "#a #b".
func (m ClipMeta) HashtagLine() string {
	parts := make([]string, len(m.Hashtags))
	for i, h := range m.Hashtags {
		parts[i] = "#" + h
	}
	return strings.Join(parts, " ")
}

// UploadText renders everything needed for a manual upload as plain text.
func UploadText(title, description string, m ClipMeta) string {
	var b strings.Builder
	fmt.Fprintf(&b, "TITLE\n%s\n\nDESCRIPTION\n%s", title, strings.TrimSpace(description))
	if h := m.HashtagLine(); h != "" {
		fmt.Fprintf(&b, "\n\n%s", h)
	}
	fmt.Fprintf(&b, "\n\nTAGS\n%s\n\nVISIBILITY\n%s\n\nCATEGORY\n%s (%s)\n\nMADE FOR KIDS\n%s\n",
		strings.Join(m.Tags, ", "), m.Visibility, CategoryName(m.Category), m.Category, map[bool]string{true: "yes", false: "no"}[m.MadeForKids])
	return b.String()
}

// CategoryName maps the common YouTube category ids to names.
func CategoryName(id string) string {
	if n, ok := youtubeCategories[id]; ok {
		return n
	}
	return "Category"
}

var youtubeCategories = map[string]string{
	"1": "Film & Animation", "2": "Autos & Vehicles", "10": "Music", "15": "Pets & Animals", "17": "Sports",
	"19": "Travel & Events", "20": "Gaming", "22": "People & Blogs", "23": "Comedy", "24": "Entertainment",
	"25": "News & Politics", "26": "Howto & Style", "27": "Education", "28": "Science & Technology",
}

func cleanList(in []string, clean func(string) string) []string {
	out := make([]string, 0, len(in))
	seen := map[string]bool{}
	for _, s := range in {
		s = clean(s)
		k := strings.ToLower(s)
		if s == "" || seen[k] {
			continue
		}
		seen[k] = true
		out = append(out, s)
	}
	return out
}

func trimRunes(s string, n int) string {
	r := []rune(s)
	if len(r) > n {
		return string(r[:n]) + "…"
	}
	return s
}
