package httpapi

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

func makeSignedRequest(t *testing.T, secret string, payload map[string]any) string {
	t.Helper()
	raw, err := json.Marshal(payload)
	if err != nil {
		t.Fatal(err)
	}
	encPayload := base64.RawURLEncoding.EncodeToString(raw)
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(encPayload))
	encSig := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	return encSig + "." + encPayload
}

func TestParseMetaSignedRequest(t *testing.T) {
	secret := "test-secret"
	sr := makeSignedRequest(t, secret, map[string]any{
		"user_id":   "123456789",
		"algorithm": "HMAC-SHA256",
	})

	p, err := parseMetaSignedRequest(sr, secret)
	if err != nil {
		t.Fatalf("expected valid signed request, got %v", err)
	}
	if p.UserID != "123456789" {
		t.Fatalf("expected user_id 123456789, got %q", p.UserID)
	}

	if _, err := parseMetaSignedRequest(sr, "wrong-secret"); err == nil {
		t.Fatal("expected error for wrong secret")
	}
}

func TestMetaDataDeletionHandler(t *testing.T) {
	gin.SetMode(gin.TestMode)
	s := &Server{}
	r := gin.New()
	r.POST("/api/meta/data-deletion", s.metaDataDeletion)

	t.Setenv("FACEBOOK_APP_SECRET", "app-secret-123")
	sr := makeSignedRequest(t, "app-secret-123", map[string]any{
		"user_id":   "98765",
		"algorithm": "HMAC-SHA256",
	})

	form := url.Values{}
	form.Set("signed_request", sr)
	req := httptest.NewRequest(http.MethodPost, "/api/meta/data-deletion", strings.NewReader(form.Encode()))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.Host = "clips.3logiq.com"
	req.Header.Set("X-Forwarded-Proto", "https")

	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", rec.Code, rec.Body.String())
	}

	var resp struct {
		URL              string `json:"url"`
		ConfirmationCode string `json:"confirmation_code"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}
	if resp.ConfirmationCode == "" {
		t.Fatal("expected non-empty confirmation_code")
	}
	wantPrefix := "https://clips.3logiq.com/data-deletion?code=" + resp.ConfirmationCode
	if resp.URL != wantPrefix {
		t.Fatalf("expected url %q, got %q", wantPrefix, resp.URL)
	}
}
