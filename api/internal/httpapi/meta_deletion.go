package httpapi

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"os"
	"strings"

	"github.com/gin-gonic/gin"
)

type metaSignedPayload struct {
	UserID    string `json:"user_id"`
	Algorithm string `json:"algorithm"`
}

// metaDataDeletion implements Meta's Data Deletion Request Callback spec:
// https://developers.facebook.com/docs/apps/delete-data/
func (s *Server) metaDataDeletion(c *gin.Context) {
	if c.Request.Method == http.MethodGet {
		c.JSON(http.StatusOK, gin.H{"ok": true})
		return
	}

	signedReq := c.PostForm("signed_request")
	if signedReq == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "missing signed_request"})
		return
	}

	payload, err := parseMetaSignedRequest(signedReq, os.Getenv("FACEBOOK_APP_SECRET"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	code := randomHex(8)
	if s.Log != nil {
		s.Log.Info("meta data deletion requested", "user_id", payload.UserID, "confirmation_code", code)
	}

	scheme := "https"
	if proto := c.GetHeader("X-Forwarded-Proto"); proto != "" {
		scheme = strings.Split(proto, ",")[0]
	} else if c.Request.TLS == nil && strings.HasPrefix(c.Request.Host, "localhost") {
		scheme = "http"
	}
	statusURL := scheme + "://" + c.Request.Host + "/data-deletion?code=" + code

	c.JSON(http.StatusOK, gin.H{
		"url":               statusURL,
		"confirmation_code": code,
	})
}

func parseMetaSignedRequest(signedReq, appSecret string) (*metaSignedPayload, error) {
	parts := strings.SplitN(signedReq, ".", 2)
	if len(parts) != 2 || parts[0] == "" || parts[1] == "" {
		return nil, errInvalidSignedRequest
	}
	sig, err := decodeBase64URL(parts[0])
	if err != nil {
		return nil, errInvalidSignedRequest
	}
	rawPayload, err := decodeBase64URL(parts[1])
	if err != nil {
		return nil, errInvalidSignedRequest
	}

	if appSecret != "" {
		mac := hmac.New(sha256.New, []byte(appSecret))
		mac.Write([]byte(parts[1]))
		if !hmac.Equal(sig, mac.Sum(nil)) {
			return nil, errInvalidSignedRequest
		}
	}

	var p metaSignedPayload
	if err := json.Unmarshal(rawPayload, &p); err != nil {
		return nil, errInvalidSignedRequest
	}
	return &p, nil
}

var errInvalidSignedRequest = &httpErr{msg: "invalid signed_request"}

type httpErr struct{ msg string }

func (e *httpErr) Error() string { return e.msg }

func decodeBase64URL(s string) ([]byte, error) {
	return base64.RawURLEncoding.DecodeString(strings.TrimRight(s, "="))
}

func randomHex(nBytes int) string {
	b := make([]byte, nBytes)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}
