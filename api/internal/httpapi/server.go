// Package httpapi exposes the REST + SSE API consumed by the web UI.
package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode"

	"github.com/gin-gonic/gin"
	"github.com/redis/go-redis/v9"

	"github.com/malinanu/youtubeclipping/api/internal/auth"
	"github.com/malinanu/youtubeclipping/api/internal/config"
	"github.com/malinanu/youtubeclipping/api/internal/events"
	"github.com/malinanu/youtubeclipping/api/internal/llm"
	"github.com/malinanu/youtubeclipping/api/internal/media"
	"github.com/malinanu/youtubeclipping/api/internal/postiz"
	"github.com/malinanu/youtubeclipping/api/internal/store"
	"github.com/malinanu/youtubeclipping/api/internal/tasks"
	"github.com/malinanu/youtubeclipping/api/internal/track"
	"github.com/malinanu/youtubeclipping/api/internal/ytdlp"
)

type Server struct {
	Cfg    *config.Config
	Store  *store.Store
	Auth   *auth.Auth
	Enq    *tasks.Enqueuer
	Bus    *events.Bus
	Redis  *redis.Client
	YtDlp  *ytdlp.Client
	Layout media.Layout
	Log    *slog.Logger
}

var uuidRe = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

func (s *Server) Router() *gin.Engine {
	gin.SetMode(gin.ReleaseMode)
	r := gin.New()
	r.Use(gin.Recovery(), s.logger())
	r.MaxMultipartMemory = 2 << 20
	_ = r.SetTrustedProxies([]string{"127.0.0.1", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"})

	r.GET("/healthz", func(c *gin.Context) { c.JSON(200, gin.H{"ok": true}) })

	api := r.Group("/api")
	api.POST("/auth/login", s.login)
	api.POST("/auth/logout", s.logout)
	api.GET("/meta/data-deletion", s.metaDataDeletion)
	api.POST("/meta/data-deletion", s.metaDataDeletion)

	p := api.Group("", s.Auth.Middleware())
	p.GET("/auth/me", func(c *gin.Context) { c.JSON(200, gin.H{"email": s.Cfg.AdminEmail}) })
	p.GET("/events", s.sse)
	p.GET("/system", s.system)

	p.GET("/videos", s.listVideos)
	p.POST("/videos", s.createVideo)
	p.GET("/videos/:id", s.withUUID(s.getVideo))
	p.DELETE("/videos/:id", s.withUUID(s.deleteVideo))
	p.POST("/videos/:id/retry", s.withUUID(s.retryVideo))
	p.POST("/videos/:id/transcribe", s.withUUID(s.retranscribe))
	p.GET("/videos/:id/transcript", s.withUUID(s.getTranscript))
	p.GET("/videos/:id/proxy", s.withUUID(s.serveProxy))
	p.GET("/videos/:id/thumb", s.withUUID(s.serveThumb))
	p.POST("/uploads", s.uploadInit)
	p.GET("/uploads/:id", s.withUUID(s.uploadStatus))
	p.PUT("/uploads/:id", s.withUUID(s.uploadChunk))
	p.POST("/uploads/:id/complete", s.withUUID(s.uploadComplete))
	p.GET("/videos/:id/clips", s.withUUID(s.listClips))
	p.POST("/videos/:id/clips", s.withUUID(s.createClip))
	p.POST("/videos/:id/suggest", s.withUUID(s.suggest))
	p.GET("/videos/:id/suggest", s.withUUID(s.suggestStatus))

	p.GET("/clips/:id", s.withUUID(s.getClip))
	p.PUT("/clips/:id", s.withUUID(s.updateClip))
	p.DELETE("/clips/:id", s.withUUID(s.deleteClip))
	p.POST("/clips/:id/render", s.withUUID(s.renderClip))
	p.GET("/clips/:id/file/:kind", s.withUUID(s.serveClipFile))
	p.POST("/clips/:id/track", s.withUUID(s.startTrack))
	p.POST("/clips/:id/meta/generate", s.withUUID(s.generateMeta))
	p.GET("/clips/:id/track", s.withUUID(s.trackStatus))
	p.DELETE("/clips/:id/track", s.withUUID(s.clearTrack))
	p.GET("/clips/:id/publications", s.withUUID(s.listPublications))
	p.POST("/clips/:id/publish", s.withUUID(s.publishClip))

	p.GET("/styles", s.listStyles)
	p.POST("/styles", s.saveStyle)
	p.PUT("/styles/:id", s.withUUID(s.saveStyle))
	p.DELETE("/styles/:id", s.withUUID(s.deleteStyle))

	p.GET("/settings", s.getSettings)
	p.PUT("/settings", s.putSettings)
	p.POST("/settings/cookies", s.uploadCookies)
	p.POST("/settings/youtube-test", s.youtubeTest)
	p.POST("/settings/postiz-test", s.postizTest)
	p.GET("/settings/gemini-models", s.geminiModels)
	p.DELETE("/settings/cookies", s.deleteCookies)
	p.GET("/postiz/integrations", s.postizIntegrations)
	p.POST("/videos/:id/publish-all", s.withUUID(s.publishAll))
	p.PUT("/videos/:id/layout", s.withUUID(s.setVideoLayout))
	p.POST("/videos/:id/detect-facecam", s.withUUID(s.detectFacecam))
	p.GET("/videos/:id/publications", s.withUUID(s.videoPublications))
	return r
}

func (s *Server) logger() gin.HandlerFunc {
	return func(c *gin.Context) {
		start := time.Now()
		c.Next()
		if c.Request.URL.Path == "/healthz" || c.Request.URL.Path == "/api/events" {
			return
		}
		s.Log.Info("http", "method", c.Request.Method, "path", c.Request.URL.Path, "status", c.Writer.Status(),
			"ms", time.Since(start).Milliseconds())
	}
}

func (s *Server) withUUID(h gin.HandlerFunc) gin.HandlerFunc {
	return func(c *gin.Context) {
		if !uuidRe.MatchString(c.Param("id")) {
			c.JSON(400, gin.H{"error": "invalid id"})
			return
		}
		h(c)
	}
}

func fail(c *gin.Context, err error) {
	if errors.Is(err, store.ErrNotFound) {
		c.JSON(404, gin.H{"error": "not found"})
		return
	}
	c.JSON(500, gin.H{"error": err.Error()})
}

func bad(c *gin.Context, msg string) { c.JSON(400, gin.H{"error": msg}) }

// ---------- auth ----------

func (s *Server) login(c *gin.Context) {
	if !s.Auth.Allow(c.ClientIP()) {
		c.JSON(429, gin.H{"error": "too many attempts, try again shortly"})
		return
	}
	var in struct{ Email, Password string }
	if err := c.ShouldBindJSON(&in); err != nil {
		bad(c, "invalid body")
		return
	}
	if !s.Auth.CheckCredentials(in.Email, in.Password) {
		c.JSON(401, gin.H{"error": "invalid email or password"})
		return
	}
	s.Auth.SetCookie(c)
	c.JSON(200, gin.H{"email": s.Cfg.AdminEmail})
}

func (s *Server) logout(c *gin.Context) {
	s.Auth.ClearCookie(c)
	c.JSON(200, gin.H{"ok": true})
}

// ---------- SSE ----------

func (s *Server) sse(c *gin.Context) {
	c.Header("Content-Type", "text/event-stream")
	c.Header("Cache-Control", "no-cache")
	c.Header("Connection", "keep-alive")
	c.Header("X-Accel-Buffering", "no") // nginx/CloudPanel: disable buffering
	ctx := c.Request.Context()
	ch := s.Bus.Subscribe(ctx)
	ping := time.NewTicker(10 * time.Second)
	defer ping.Stop()
	c.Writer.WriteHeader(200)
	// A named hello event (plus pings) lets the browser verify that events
	// actually arrive; buffering proxies would otherwise fail silently.
	_, _ = io.WriteString(c.Writer, "retry: 3000\nevent: hello\ndata: {}\n\n")
	// Pad past proxy buffers (2-8 KB) so the first bytes flush immediately.
	_, _ = io.WriteString(c.Writer, ":"+strings.Repeat(" ", 4096)+"\n\n")
	c.Writer.Flush()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ping.C:
			_, _ = io.WriteString(c.Writer, "event: ping\ndata: {}\n\n")
			c.Writer.Flush()
		case e, ok := <-ch:
			if !ok {
				return
			}
			b, _ := json.Marshal(e)
			_, _ = fmt.Fprintf(c.Writer, "data: %s\n\n", b)
			c.Writer.Flush()
		}
	}
}

func (s *Server) system(c *gin.Context) {
	names := []string{}
	seen := map[string]bool{}
	for _, dir := range []string{s.Cfg.WhisperModels, s.Cfg.WhisperBundle} {
		if dir == "" {
			continue
		}
		models, _ := filepath.Glob(filepath.Join(dir, "ggml-*.bin"))
		for _, m := range models {
			n := strings.TrimSuffix(strings.TrimPrefix(filepath.Base(m), "ggml-"), ".bin")
			if !seen[n] {
				seen[n] = true
				names = append(names, n)
			}
		}
	}
	_, cookieErr := os.Stat(s.Cfg.CookiesFile)
	c.JSON(200, gin.H{
		"ytdlpVersion":  s.YtDlp.Version(c.Request.Context()),
		"whisperModels": names,
		"cookiesSet":    s.Cfg.CookiesFile != "" && cookieErr == nil,
	})
}

// ---------- videos ----------

func (s *Server) listVideos(c *gin.Context) {
	vs, err := s.Store.ListVideos(c.Request.Context(), 200)
	if err != nil {
		fail(c, err)
		return
	}
	c.JSON(200, vs)
}

func (s *Server) createVideo(c *gin.Context) {
	var in struct {
		URL string `json:"url"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		bad(c, "invalid body")
		return
	}
	norm, platform, err := ytdlp.ValidateURL(in.URL)
	if err != nil {
		bad(c, err.Error())
		return
	}
	ctx := c.Request.Context()
	v, err := s.Store.CreateVideo(ctx, norm, platform)
	if err != nil {
		fail(c, err)
		return
	}
	if err := s.Enq.Ingest(ctx, v.ID); err != nil {
		// Don't leave the video stuck in "queued": mark it failed so Retry is offered.
		_ = s.Store.SetVideoStatus(context.WithoutCancel(ctx), v.ID, "failed", "", 0, "could not queue job (is Redis reachable?): "+err.Error())
		fail(c, err)
		return
	}
	c.JSON(201, v)
}

func (s *Server) getVideo(c *gin.Context) {
	v, err := s.Store.GetVideo(c.Request.Context(), c.Param("id"))
	if err != nil {
		fail(c, err)
		return
	}
	c.JSON(200, v)
}

func (s *Server) deleteVideo(c *gin.Context) {
	id := c.Param("id")
	ctx := c.Request.Context()
	clips, _ := s.Store.ListClips(ctx, id)
	if err := s.Store.DeleteVideo(ctx, id); err != nil {
		fail(c, err)
		return
	}
	_ = os.RemoveAll(s.Layout.VideoDir(id))
	for _, cl := range clips {
		_ = os.RemoveAll(s.Layout.ClipDir(cl.ID))
	}
	c.Status(204)
}

func (s *Server) retryVideo(c *gin.Context) {
	ctx := c.Request.Context()
	v, err := s.Store.GetVideo(ctx, c.Param("id"))
	if err != nil {
		fail(c, err)
		return
	}
	if v.AudioPath != "" {
		if abs, ok := s.Layout.Abs(v.AudioPath); ok {
			if _, err := os.Stat(abs); err == nil {
				_ = s.Store.SetVideoStatus(ctx, v.ID, "transcribing", "queued", 0, "")
				if err := s.Enq.Transcribe(ctx, v.ID); err != nil {
					_ = s.Store.SetVideoStatus(context.WithoutCancel(ctx), v.ID, "failed", "", 0, "could not queue job: "+err.Error())
					fail(c, err)
					return
				}
				c.JSON(202, gin.H{"queued": "transcribe"})
				return
			}
		}
	}
	_ = s.Store.SetVideoStatus(ctx, v.ID, "queued", "", 0, "")
	if err := s.Enq.Ingest(ctx, v.ID); err != nil {
		_ = s.Store.SetVideoStatus(context.WithoutCancel(ctx), v.ID, "failed", "", 0, "could not queue job: "+err.Error())
		fail(c, err)
		return
	}
	c.JSON(202, gin.H{"queued": "ingest"})
}

func (s *Server) retranscribe(c *gin.Context) {
	ctx := c.Request.Context()
	v, err := s.Store.GetVideo(ctx, c.Param("id"))
	if err != nil {
		fail(c, err)
		return
	}
	if v.AudioPath == "" {
		bad(c, "source audio was purged; use retry to re-import")
		return
	}
	_ = os.RemoveAll(filepath.Join(s.Layout.VideoDir(v.ID), "whisper")) // start fresh, no resumed chunks
	_ = s.Store.SetVideoStatus(ctx, v.ID, "transcribing", "queued", 0, "")
	if err := s.Enq.Transcribe(ctx, v.ID); err != nil {
		_ = s.Store.SetVideoStatus(context.WithoutCancel(ctx), v.ID, "failed", "", 0, "could not queue job: "+err.Error())
		fail(c, err)
		return
	}
	c.JSON(202, gin.H{"queued": true})
}

func (s *Server) getTranscript(c *gin.Context) {
	t, err := s.Store.GetTranscript(c.Request.Context(), c.Param("id"))
	if err != nil {
		fail(c, err)
		return
	}
	c.JSON(200, t)
}

func (s *Server) serveProxy(c *gin.Context) {
	v, err := s.Store.GetVideo(c.Request.Context(), c.Param("id"))
	if err != nil {
		fail(c, err)
		return
	}
	p, ok := s.Layout.Abs(v.ProxyPath)
	if !ok {
		c.JSON(404, gin.H{"error": "proxy not available"})
		return
	}
	c.Header("Cache-Control", "private, max-age=86400")
	c.File(p) // http.ServeContent: supports Range requests for seeking
}

// ---------- clips ----------

func (s *Server) listClips(c *gin.Context) {
	cl, err := s.Store.ListClips(c.Request.Context(), c.Param("id"))
	if err != nil {
		fail(c, err)
		return
	}
	c.JSON(200, cl)
}

func validateClip(in *store.ClipInput, durMs int64) error {
	if in.StartMs < 0 || in.EndMs <= in.StartMs {
		return errors.New("end must be after start")
	}
	if durMs > 0 && in.EndMs > durMs+1000 {
		return errors.New("clip ends after the video")
	}
	if in.EndMs-in.StartMs > 15*60*1000 {
		return errors.New("clips are limited to 15 minutes")
	}
	if in.EndMs-in.StartMs < 1000 {
		return errors.New("clips must be at least 1 second")
	}
	switch in.Aspect {
	case "9:16", "16:9", "1:1":
	case "":
		in.Aspect = "9:16"
	default:
		return errors.New("invalid aspect")
	}
	if in.CropX < 0 || in.CropX > 1 {
		in.CropX = 0.5
	}
	if in.CaptionStyleID != nil && !uuidRe.MatchString(*in.CaptionStyleID) {
		in.CaptionStyleID = nil
	}
	in.Title = strings.TrimSpace(in.Title)
	in.Description = strings.TrimSpace(in.Description)
	if err := store.ValidateText(in.Title, in.Description); err != nil {
		return err
	}
	if err := in.Meta.Normalize(); err != nil {
		return err
	}
	if len(in.WordOverrides) > 20000 {
		return errors.New("too many word overrides")
	}
	return nil
}

func (s *Server) createClip(c *gin.Context) {
	ctx := c.Request.Context()
	v, err := s.Store.GetVideo(ctx, c.Param("id"))
	if err != nil {
		fail(c, err)
		return
	}
	in := store.ClipInput{Aspect: "9:16", CropX: 0.5, CaptionsEnabled: true}
	if err := c.ShouldBindJSON(&in); err != nil {
		bad(c, "invalid body")
		return
	}
	if in.Meta.Empty() {
		st, _ := s.Store.GetSettings(ctx)
		in.Meta = tasks.Resolve(s.Cfg, st).ShortsDefaults
	}
	if in.Layout == nil {
		in.Layout = v.DefaultLayout()
	}
	if err := validateClip(&in, v.DurationMs); err != nil {
		bad(c, err.Error())
		return
	}
	if in.CaptionStyleID == nil {
		if st, err := s.Store.GetStyle(ctx, ""); err == nil {
			in.CaptionStyleID = &st.ID
		}
	}
	cl, err := s.Store.CreateClip(ctx, v.ID, in)
	if err != nil {
		fail(c, err)
		return
	}
	c.JSON(201, cl)
}

func (s *Server) getClip(c *gin.Context) {
	cl, err := s.Store.GetClip(c.Request.Context(), c.Param("id"))
	if err != nil {
		fail(c, err)
		return
	}
	c.JSON(200, cl)
}

func (s *Server) updateClip(c *gin.Context) {
	ctx := c.Request.Context()
	cur, err := s.Store.GetClip(ctx, c.Param("id"))
	if err != nil {
		fail(c, err)
		return
	}
	v, err := s.Store.GetVideo(ctx, cur.VideoID)
	if err != nil {
		fail(c, err)
		return
	}
	in := store.ClipInput{StartMs: cur.StartMs, EndMs: cur.EndMs, Title: cur.Title, Description: cur.Description,
		Aspect: cur.Aspect, CropX: cur.CropX, CaptionsEnabled: cur.CaptionsEnabled, CaptionStyleID: cur.CaptionStyleID,
		WordOverrides: cur.WordOverrides, Meta: cur.Meta, Layout: &cur.Layout}
	if err := c.ShouldBindJSON(&in); err != nil {
		bad(c, "invalid body")
		return
	}
	if err := validateClip(&in, v.DurationMs); err != nil {
		bad(c, err.Error())
		return
	}
	cl, err := s.Store.UpdateClip(ctx, cur.ID, in)
	if err != nil {
		fail(c, err)
		return
	}
	c.JSON(200, cl)
}

func (s *Server) deleteClip(c *gin.Context) {
	id := c.Param("id")
	if err := s.Store.DeleteClip(c.Request.Context(), id); err != nil {
		fail(c, err)
		return
	}
	_ = os.RemoveAll(s.Layout.ClipDir(id))
	c.Status(204)
}

func (s *Server) renderClip(c *gin.Context) {
	ctx := c.Request.Context()
	cl, err := s.Store.GetClip(ctx, c.Param("id"))
	if err != nil {
		fail(c, err)
		return
	}
	if cl.Status == "queued" || cl.Status == "rendering" {
		c.JSON(409, gin.H{"error": "clip is already rendering"})
		return
	}
	if err := s.Store.SetClipStatus(ctx, cl.ID, "queued", 0, ""); err != nil {
		fail(c, err)
		return
	}
	if err := s.Enq.Render(ctx, cl.ID); err != nil {
		_ = s.Store.SetClipStatus(ctx, cl.ID, "failed", 0, err.Error())
		fail(c, err)
		return
	}
	s.Bus.Publish(ctx, events.Event{Kind: "clip", ID: cl.ID, VideoID: cl.VideoID, Status: "queued"}, true)
	c.JSON(202, gin.H{"queued": true})
}

func (s *Server) serveClipFile(c *gin.Context) {
	cl, err := s.Store.GetClip(c.Request.Context(), c.Param("id"))
	if err != nil {
		fail(c, err)
		return
	}
	var rel, name, ctype string
	base := safeName(cl.Title)
	switch c.Param("kind") {
	case "mp4":
		rel, name, ctype = cl.OutputPath, base+".mp4", "video/mp4"
	case "srt":
		rel, name, ctype = cl.SRTPath, base+".srt", "application/x-subrip"
	case "thumb":
		rel, name, ctype = cl.ThumbPath, base+".jpg", "image/jpeg"
	case "meta":
		c.Header("Content-Disposition", fmt.Sprintf(`attachment; filename=%q`, base+" - details.txt"))
		c.Data(200, "text/plain; charset=utf-8", []byte(store.UploadText(cl.Title, cl.Description, cl.Meta)))
		return
	default:
		bad(c, "unknown file kind")
		return
	}
	p, ok := s.Layout.Abs(rel)
	if !ok {
		c.JSON(404, gin.H{"error": "file not available"})
		return
	}
	c.Header("Content-Type", ctype)
	c.Header("Cache-Control", "private, no-cache")
	if c.Query("download") == "1" {
		c.Header("Content-Disposition", contentDisposition(name))
		http.ServeFile(c.Writer, c.Request, p)
		return
	}
	c.File(p)
}

// safeName turns a clip title into a file name: it keeps Unicode letters and
// ordinary punctuation, removing only characters that are illegal or risky
// in file names on common systems.
func safeName(title string) string {
	var b strings.Builder
	for _, r := range title {
		switch {
		case unicode.IsControl(r), strings.ContainsRune(`<>:"/\|?*`, r):
			b.WriteRune(' ')
		default:
			b.WriteRune(r)
		}
	}
	s := strings.Join(strings.Fields(b.String()), " ")
	if r := []rune(s); len(r) > 80 {
		s = string(r[:80])
	}
	s = strings.Trim(s, " .")
	if s == "" {
		return "clip"
	}
	return s
}

// contentDisposition builds an RFC 6266 attachment header with an ASCII
// fallback name plus the exact UTF-8 name.
func contentDisposition(name string) string {
	ext := filepath.Ext(name)
	var ascii strings.Builder
	for _, r := range strings.TrimSuffix(name, ext) {
		if r >= 0x20 && r < 0x7f && r != '"' && r != '\\' {
			ascii.WriteRune(r)
		}
	}
	fallback := strings.Trim(strings.Join(strings.Fields(ascii.String()), " "), " .")
	if fallback == "" {
		fallback = "clip"
	}
	return `attachment; filename="` + fallback + ext + `"; filename*=UTF-8''` + rfc5987(name)
}

// rfc5987 percent-encodes everything outside RFC 5987 attr-char.
func rfc5987(s string) string {
	const ok = "!#$&+-.^_`|~"
	var b strings.Builder
	for _, c := range []byte(s) {
		if (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || strings.IndexByte(ok, c) >= 0 {
			b.WriteByte(c)
		} else {
			fmt.Fprintf(&b, "%%%02X", c)
		}
	}
	return b.String()
}

// ---------- Shorts details ----------

// generateMeta drafts title, description, hashtags and tags with the AI
// provider. Nothing is saved: the editor reviews and saves.
func (s *Server) generateMeta(c *gin.Context) {
	ctx, cancel := context.WithTimeout(c.Request.Context(), 3*time.Minute)
	defer cancel()
	cl, err := s.Store.GetClip(ctx, c.Param("id"))
	if err != nil {
		fail(c, err)
		return
	}
	v, err := s.Store.GetVideo(ctx, cl.VideoID)
	if err != nil {
		fail(c, err)
		return
	}
	var in struct {
		StartMs int64  `json:"startMs"`
		EndMs   int64  `json:"endMs"`
		Title   string `json:"title"`
	}
	_ = c.ShouldBindJSON(&in)
	start, end := cl.StartMs, cl.EndMs
	if in.EndMs > in.StartMs && in.StartMs >= 0 { // unsaved range from the editor
		start, end = in.StartMs, in.EndMs
	}
	title := cl.Title
	if strings.TrimSpace(in.Title) != "" {
		title = in.Title
	}
	var text strings.Builder
	if tr, err := s.Store.GetTranscript(ctx, v.ID); err == nil {
		for _, w := range media.WordsInRange(media.MergeOverrides(tr.Words, cl.WordOverrides), start, end) {
			text.WriteString(w.Text)
			text.WriteByte(' ')
		}
	}
	st, _ := s.Store.GetSettings(ctx)
	eff := tasks.Resolve(s.Cfg, st)
	provider, key, model := eff.SuggestProvider()
	m, err := llm.GenerateMeta(ctx, llm.Options{Provider: provider, APIKey: key, Model: model}, llm.MetaInput{
		VideoTitle: v.Title, Channel: v.Channel, ClipTitle: title,
		Transcript: strings.TrimSpace(text.String()), Instructions: eff.SuggestInstruction,
	})
	if err != nil {
		if errors.Is(err, llm.ErrNoAPIKey) {
			bad(c, "Add a Gemini or Anthropic API key in Settings to write details with AI")
			return
		}
		if errors.Is(err, context.DeadlineExceeded) {
			c.JSON(504, gin.H{"error": "AI took too long to respond (timeout) — try again or switch to a faster model in Settings"})
			return
		}
		c.JSON(502, gin.H{"error": err.Error()})
		return
	}
	meta := tasks.AIClipMeta(eff.ShortsDefaults, m.Hashtags, m.Tags)
	c.JSON(200, gin.H{"title": m.Title, "description": m.Description, "hashtags": meta.Hashtags, "tags": meta.Tags})
}

// ---------- subject tracking ----------

func (s *Server) startTrack(c *gin.Context) {
	ctx := c.Request.Context()
	cl, err := s.Store.GetClip(ctx, c.Param("id"))
	if err != nil {
		fail(c, err)
		return
	}
	var in struct {
		AtMs int64     `json:"atMs"`
		Box  track.Box `json:"box"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		bad(c, "invalid body")
		return
	}
	if in.AtMs < cl.StartMs || in.AtMs > cl.EndMs {
		bad(c, "pick the subject on a frame inside the clip")
		return
	}
	if !in.Box.Valid() {
		bad(c, "draw a box around the subject")
		return
	}
	tasks.SetTrackState(ctx, s.Redis, s.Bus, cl, tasks.TrackState{Status: "queued"}, true)
	if err := s.Enq.Track(ctx, tasks.TrackPayload{ClipID: cl.ID, AtMs: in.AtMs, Box: in.Box}); err != nil {
		fail(c, err)
		return
	}
	c.JSON(202, gin.H{"status": "queued"})
}

func (s *Server) trackStatus(c *gin.Context) {
	raw, err := s.Redis.Get(c.Request.Context(), tasks.TrackKey(c.Param("id"))).Bytes()
	if err != nil {
		c.JSON(200, gin.H{"status": "idle"})
		return
	}
	c.Data(200, "application/json", raw)
}

func (s *Server) clearTrack(c *gin.Context) {
	ctx := c.Request.Context()
	if err := s.Store.SetClipTrack(ctx, c.Param("id"), nil); err != nil {
		fail(c, err)
		return
	}
	s.Redis.Del(ctx, tasks.TrackKey(c.Param("id")))
	cl, err := s.Store.GetClip(ctx, c.Param("id"))
	if err != nil {
		fail(c, err)
		return
	}
	c.JSON(200, cl)
}

// ---------- suggestions ----------

func (s *Server) suggest(c *gin.Context) {
	ctx := c.Request.Context()
	id := c.Param("id")
	if _, err := s.Store.GetTranscript(ctx, id); err != nil {
		bad(c, "transcript not ready yet")
		return
	}
	var in struct {
		Replace      bool   `json:"replace"`
		Instructions string `json:"instructions"`
	}
	_ = c.ShouldBindJSON(&in)
	if len(in.Instructions) > 2000 {
		in.Instructions = in.Instructions[:2000]
	}
	st, _ := json.Marshal(tasks.SuggestState{Status: "queued", At: time.Now().Unix()})
	s.Redis.Set(ctx, tasks.SuggestKey(id), st, 2*time.Hour)
	if err := s.Enq.Suggest(ctx, tasks.SuggestPayload{VideoID: id, Replace: in.Replace, Instructions: in.Instructions}); err != nil {
		fail(c, err)
		return
	}
	c.JSON(202, gin.H{"status": "queued"})
}

func (s *Server) suggestStatus(c *gin.Context) {
	raw, err := s.Redis.Get(c.Request.Context(), tasks.SuggestKey(c.Param("id"))).Bytes()
	if err != nil {
		c.JSON(200, gin.H{"status": "idle"})
		return
	}
	c.Data(200, "application/json", raw)
}

// ---------- publishing ----------

func (s *Server) listPublications(c *gin.Context) {
	ps, err := s.Store.ListPublications(c.Request.Context(), c.Param("id"))
	if err != nil {
		fail(c, err)
		return
	}
	c.JSON(200, ps)
}

func (s *Server) publishClip(c *gin.Context) {
	ctx := c.Request.Context()
	cl, err := s.Store.GetClip(ctx, c.Param("id"))
	if err != nil {
		fail(c, err)
		return
	}
	if !cl.HasOutput {
		bad(c, "render the clip first")
		return
	}
	var in struct {
		Targets     []postiz.Target `json:"targets"`
		Content     string          `json:"content"`
		ScheduledAt *time.Time      `json:"scheduledAt"`
		Draft       bool            `json:"draft"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		bad(c, "invalid body")
		return
	}
	if len(in.Targets) == 0 {
		bad(c, "select at least one channel")
		return
	}
	for _, t := range in.Targets {
		if t.IntegrationID == "" || t.Identifier == "" {
			bad(c, "each target needs integrationId and identifier")
			return
		}
	}
	targets, _ := json.Marshal(in.Targets)
	pub, err := s.Store.CreatePublication(ctx, &store.Publication{
		ClipID: cl.ID, Integrations: targets, Content: in.Content, ScheduledAt: in.ScheduledAt,
	})
	if err != nil {
		fail(c, err)
		return
	}
	if err := s.Enq.Publish(ctx, tasks.PublishPayload{PublicationID: pub.ID, Draft: in.Draft}); err != nil {
		fail(c, err)
		return
	}
	c.JSON(202, pub)
}

// postText is what goes in the post body: description, then hashtags.
func postText(cl *store.Clip) string {
	parts := []string{}
	if d := strings.TrimSpace(cl.Description); d != "" {
		parts = append(parts, d)
	}
	if h := cl.Meta.HashtagLine(); h != "" {
		parts = append(parts, h)
	}
	if len(parts) == 0 {
		parts = append(parts, cl.Title)
	}
	return strings.Join(parts, "\n\n")
}

// scheduleAt returns when the i-th post of a batch goes out: nil = now.
// With a start time, posts go out at start, start+spacing, ...; without one,
// the first goes now and the rest every spacing.
func scheduleAt(start *time.Time, spacing time.Duration, i int, now time.Time) *time.Time {
	if start == nil && (spacing <= 0 || i == 0) {
		return nil
	}
	base := now
	if start != nil && start.After(now) {
		base = *start
	}
	t := base.Add(time.Duration(i) * spacing).UTC()
	return &t
}

// publishAll posts several clips to the chosen Postiz channels in one go.
// Clips that are not rendered yet are rendered first; their posts wait and
// are released by the render job.
func (s *Server) publishAll(c *gin.Context) {
	ctx := c.Request.Context()
	v, err := s.Store.GetVideo(ctx, c.Param("id"))
	if err != nil {
		fail(c, err)
		return
	}
	var in struct {
		ClipIDs    []string        `json:"clipIds"`
		Targets    []postiz.Target `json:"targets"`
		StartAt    *time.Time      `json:"startAt"`
		SpacingMin int             `json:"spacingMin"`
		Draft      bool            `json:"draft"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		bad(c, "invalid body")
		return
	}
	if len(in.ClipIDs) == 0 {
		bad(c, "select at least one clip")
		return
	}
	if len(in.Targets) == 0 {
		bad(c, "select at least one channel")
		return
	}
	for _, t := range in.Targets {
		if t.IntegrationID == "" || t.Identifier == "" {
			bad(c, "each channel needs integrationId and identifier")
			return
		}
	}
	if in.SpacingMin < 0 || in.SpacingMin > 7*24*60 {
		bad(c, "spacing must be between 0 minutes and 7 days")
		return
	}
	eff := s.effective(ctx)
	if !postiz.New(eff.PostizURL, eff.PostizAPIKey).Configured() {
		bad(c, "Postiz is not configured; add its URL and API key in Settings")
		return
	}
	targets, _ := json.Marshal(in.Targets)
	now := time.Now()
	type result struct {
		ClipID      string     `json:"clipId"`
		Status      string     `json:"status"`
		ScheduledAt *time.Time `json:"scheduledAt"`
		Error       string     `json:"error,omitempty"`
	}
	out := []result{}
	for i, id := range in.ClipIDs {
		cl, err := s.Store.GetClip(ctx, id)
		if err != nil || cl.VideoID != v.ID {
			out = append(out, result{ClipID: id, Status: "failed", Error: "clip not found in this video"})
			continue
		}
		when := scheduleAt(in.StartAt, time.Duration(in.SpacingMin)*time.Minute, i, now)
		rendering := cl.Status == "queued" || cl.Status == "rendering"
		status := "queued"
		if !cl.HasOutput || rendering {
			status = "waiting"
		}
		pub, err := s.Store.CreatePublication(ctx, &store.Publication{ClipID: cl.ID, Integrations: targets,
			Content: postText(cl), ScheduledAt: when, Status: status, Draft: in.Draft})
		if err != nil {
			out = append(out, result{ClipID: cl.ID, Status: "failed", Error: err.Error()})
			continue
		}
		switch {
		case status == "queued":
			err = s.Enq.Publish(ctx, tasks.PublishPayload{PublicationID: pub.ID, Draft: in.Draft})
		case !rendering:
			if err = s.Store.SetClipStatus(ctx, cl.ID, "queued", 0, ""); err == nil {
				err = s.Enq.Render(ctx, cl.ID)
			}
			if err == nil {
				s.Bus.Publish(ctx, events.Event{Kind: "clip", ID: cl.ID, VideoID: cl.VideoID, Status: "queued"}, true)
			}
		}
		if err != nil {
			_ = s.Store.SetPublicationStatus(ctx, pub.ID, "failed", err.Error())
			out = append(out, result{ClipID: cl.ID, Status: "failed", ScheduledAt: when, Error: err.Error()})
			continue
		}
		out = append(out, result{ClipID: cl.ID, Status: status, ScheduledAt: when})
	}
	c.JSON(202, gin.H{"results": out})
}

// setVideoLayout saves the default clip layout for a video (new clips start
// with it) and, with applyToClips, applies it to every existing clip.
func (s *Server) setVideoLayout(c *gin.Context) {
	ctx := c.Request.Context()
	v, err := s.Store.GetVideo(ctx, c.Param("id"))
	if err != nil {
		fail(c, err)
		return
	}
	var in struct {
		Layout       media.ClipLayout `json:"layout"`
		ApplyToClips bool             `json:"applyToClips"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		bad(c, "invalid body")
		return
	}
	in.Layout.Normalize()
	// The headline text is per clip; the video default only keeps whether it is on,
	// so new clips fall back to their own title.
	in.Layout.Headline.Text = ""
	if err := s.Store.MergeVideoMeta(ctx, v.ID, map[string]any{"layout": in.Layout}); err != nil {
		fail(c, err)
		return
	}
	updated := 0
	if in.ApplyToClips {
		n, err := s.Store.SetVideoClipsLayout(ctx, v.ID, in.Layout)
		if err != nil {
			fail(c, err)
			return
		}
		updated = n
	}
	c.JSON(200, gin.H{"layout": in.Layout, "updatedClips": updated})
}

// detectFacecam proposes a facecam rectangle from face detection on a few
// frames of the editor preview (optionally limited to a clip's range).
func (s *Server) detectFacecam(c *gin.Context) {
	ctx, cancel := context.WithTimeout(c.Request.Context(), 2*time.Minute)
	defer cancel()
	v, err := s.Store.GetVideo(ctx, c.Param("id"))
	if err != nil {
		fail(c, err)
		return
	}
	var in struct {
		StartMs int64 `json:"startMs"`
		EndMs   int64 `json:"endMs"`
	}
	_ = c.ShouldBindJSON(&in)
	src, ok := s.Layout.Abs(v.ProxyPath)
	if !ok {
		bad(c, "the editor preview of this video is missing")
		return
	}
	rect, err := track.DetectFacecam(ctx, s.Cfg.TrackPython, src, in.StartMs, in.EndMs)
	switch {
	case errors.Is(err, track.ErrNoFace):
		c.JSON(422, gin.H{"error": err.Error()})
	case err != nil:
		c.JSON(502, gin.H{"error": err.Error()})
	default:
		c.JSON(200, gin.H{"cam": rect})
	}
}

func (s *Server) videoPublications(c *gin.Context) {
	st, err := s.Store.VideoPublishStates(c.Request.Context(), c.Param("id"))
	if err != nil {
		fail(c, err)
		return
	}
	c.JSON(200, st)
}

func (s *Server) effective(ctx context.Context) tasks.Effective {
	st, _ := s.Store.GetSettings(ctx)
	return tasks.Resolve(s.Cfg, st)
}

func (s *Server) postizIntegrations(c *gin.Context) {
	eff := s.effective(c.Request.Context())
	pc := postiz.New(eff.PostizURL, eff.PostizAPIKey)
	if !pc.Configured() {
		c.JSON(200, gin.H{"configured": false, "integrations": []any{}})
		return
	}
	list, err := pc.Integrations(c.Request.Context())
	if err != nil {
		c.JSON(502, gin.H{"error": err.Error()})
		return
	}
	c.JSON(200, gin.H{"configured": true, "integrations": list})
}

// ---------- styles ----------

func (s *Server) listStyles(c *gin.Context) {
	st, err := s.Store.ListStyles(c.Request.Context())
	if err != nil {
		fail(c, err)
		return
	}
	c.JSON(200, st)
}

func (s *Server) saveStyle(c *gin.Context) {
	var in store.CaptionStyle
	if err := c.ShouldBindJSON(&in); err != nil {
		bad(c, "invalid body")
		return
	}
	in.ID = c.Param("id")
	in.Name = strings.TrimSpace(in.Name)
	if in.Name == "" || !json.Valid(in.Config) {
		bad(c, "name and config are required")
		return
	}
	out, err := s.Store.UpsertStyle(c.Request.Context(), &in)
	if err != nil {
		if strings.Contains(err.Error(), "duplicate key") {
			bad(c, "a style with that name exists")
			return
		}
		fail(c, err)
		return
	}
	c.JSON(200, out)
}

func (s *Server) deleteStyle(c *gin.Context) {
	if err := s.Store.DeleteStyle(c.Request.Context(), c.Param("id")); err != nil {
		fail(c, err)
		return
	}
	c.Status(204)
}

// ---------- settings ----------

func mask(v string) string {
	if v == "" {
		return ""
	}
	if len(v) <= 8 {
		return "••••"
	}
	return "••••" + v[len(v)-4:]
}

func (s *Server) getSettings(c *gin.Context) {
	st, err := s.Store.GetSettings(c.Request.Context())
	if err != nil {
		fail(c, err)
		return
	}
	eff := tasks.Resolve(s.Cfg, st)
	c.JSON(200, gin.H{
		"whisperModel": eff.WhisperModel, "whisperLanguage": eff.WhisperLanguage,
		"transcribeProvider": eff.TranscribeProvider, "fallbackProvider": eff.FallbackProvider,
		"fallbackOverMinutes": eff.FallbackOverMin, "claudeModel": eff.ClaudeModel,
		"aiProvider": eff.AIProvider, "geminiModel": eff.GeminiModel,
		"postizUrl": eff.PostizURL, "publishTargets": nonNilTargets(st.PublishTargets), "publishSpacingMin": st.PublishSpacingMin,
		"suggestMinSec": eff.SuggestMinSec, "suggestMaxSec": eff.SuggestMaxSec, "suggestCount": eff.SuggestCount,
		"suggestInstructions": eff.SuggestInstruction, "autoSuggest": eff.AutoSuggest,
		"shortsHashtags": eff.ShortsDefaults.Hashtags, "shortsTags": eff.ShortsDefaults.Tags,
		"shortsCategory": eff.ShortsDefaults.Category, "shortsVisibility": eff.ShortsDefaults.Visibility,
		"secrets": gin.H{
			"anthropicApiKey": mask(eff.AnthropicAPIKey), "openaiApiKey": mask(eff.OpenAIAPIKey),
			"geminiApiKey": mask(eff.GeminiAPIKey),
			"groqApiKey":   mask(eff.GroqAPIKey), "postizApiKey": mask(eff.PostizAPIKey),
		},
	})
}

func (s *Server) putSettings(c *gin.Context) {
	ctx := c.Request.Context()
	cur, err := s.Store.GetSettings(ctx)
	if err != nil {
		fail(c, err)
		return
	}
	var in struct {
		store.Settings
		ClearSecrets []string `json:"clearSecrets"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		bad(c, "invalid body")
		return
	}
	next := in.Settings
	// Secrets: empty means "unchanged".
	keep := func(newV, oldV string) string {
		if strings.TrimSpace(newV) == "" {
			return oldV
		}
		return strings.TrimSpace(newV)
	}
	next.AnthropicAPIKey = keep(in.AnthropicAPIKey, cur.AnthropicAPIKey)
	next.GeminiAPIKey = keep(in.GeminiAPIKey, cur.GeminiAPIKey)
	next.OpenAIAPIKey = keep(in.OpenAIAPIKey, cur.OpenAIAPIKey)
	next.GroqAPIKey = keep(in.GroqAPIKey, cur.GroqAPIKey)
	next.PostizAPIKey = keep(in.PostizAPIKey, cur.PostizAPIKey)
	if next.AutoSuggest == nil {
		next.AutoSuggest = cur.AutoSuggest
	}
	defaults := store.ClipMeta{Hashtags: next.ShortsHashtags, Tags: next.ShortsTags,
		Category: next.ShortsCategory, Visibility: next.ShortsVisibility}
	if err := defaults.Normalize(); err != nil {
		bad(c, "Shorts defaults: "+err.Error())
		return
	}
	next.ShortsHashtags, next.ShortsTags = defaults.Hashtags, defaults.Tags
	next.ShortsCategory, next.ShortsVisibility = defaults.Category, defaults.Visibility
	if next.PublishSpacingMin < 0 || next.PublishSpacingMin > 7*24*60 {
		bad(c, "time between posts must be between 0 minutes and 7 days")
		return
	}
	for _, t := range next.PublishTargets {
		if t.IntegrationID == "" || t.Identifier == "" {
			bad(c, "invalid default channel")
			return
		}
	}
	for _, k := range in.ClearSecrets {
		switch k {
		case "anthropicApiKey":
			next.AnthropicAPIKey = ""
		case "geminiApiKey":
			next.GeminiAPIKey = ""
		case "openaiApiKey":
			next.OpenAIAPIKey = ""
		case "groqApiKey":
			next.GroqAPIKey = ""
		case "postizApiKey":
			next.PostizAPIKey = ""
		}
	}
	switch next.AIProvider {
	case "", "auto", "claude", "gemini":
	default:
		bad(c, "aiProvider must be auto, claude or gemini")
		return
	}
	next.GeminiModel = strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(next.GeminiModel), "models/"))
	if next.GeminiModel != "" && next.GeminiModel != cur.GeminiModel {
		if key := tasks.Resolve(s.Cfg, &next).GeminiAPIKey; key != "" {
			lctx, cancel := context.WithTimeout(ctx, 5*time.Second)
			models, lerr := llm.ListGeminiModels(lctx, "", key)
			cancel()
			if lerr == nil && len(models) > 0 && !slices.Contains(models, next.GeminiModel) {
				ex := models
				if len(ex) > 5 {
					ex = ex[:5]
				}
				bad(c, fmt.Sprintf("unknown Gemini model %q for this key; available include: %s", next.GeminiModel, strings.Join(ex, ", ")))
				return
			}
		}
	}
	if !regexp.MustCompile(`^[A-Za-z0-9._\-]*$`).MatchString(next.GeminiModel + next.ClaudeModel) {
		bad(c, "invalid model name")
		return
	}
	if !regexp.MustCompile(`^[a-z0-9.\-]*$`).MatchString(next.WhisperModel) {
		bad(c, "invalid whisper model")
		return
	}
	if next.PostizURL != "" && !strings.HasPrefix(next.PostizURL, "http://") && !strings.HasPrefix(next.PostizURL, "https://") {
		bad(c, "postiz url must start with http(s)://")
		return
	}
	next.PostizURL = strings.TrimRight(next.PostizURL, "/")
	if err := s.Store.SaveSettings(ctx, &next); err != nil {
		fail(c, err)
		return
	}
	s.getSettings(c)
}

func (s *Server) uploadCookies(c *gin.Context) {
	if s.Cfg.CookiesFile == "" {
		bad(c, "YTDLP_COOKIES_FILE is not configured")
		return
	}
	fh, err := c.FormFile("file")
	if err != nil {
		bad(c, "file is required")
		return
	}
	if fh.Size > 1<<20 {
		bad(c, "cookies file too large")
		return
	}
	f, err := fh.Open()
	if err != nil {
		fail(c, err)
		return
	}
	defer f.Close()
	data, _ := io.ReadAll(io.LimitReader(f, 1<<20))
	if !strings.Contains(string(data), "\t") {
		bad(c, "expected a Netscape-format cookies.txt")
		return
	}
	rep := ytdlp.InspectCookies(data)
	if rep.YouTube == 0 && rep.Twitch == 0 {
		bad(c, "this file has no youtube.com or twitch.tv cookies — export it while on youtube.com or twitch.tv")
		return
	}
	warning := ""
	if rep.YouTube > 0 && !rep.LoggedIn {
		warning = "These YouTube cookies look logged-out (no session cookie). YouTube will likely still block — log in first, then export again."
	}
	if rep.Twitch > 0 && !rep.TwitchLoggedIn {
		warning = strings.TrimSpace(warning + " These Twitch cookies have no auth-token — log in to Twitch first, then export again.")
	}
	// Merge by site: a Twitch upload keeps existing YouTube cookies and vice versa.
	existing, _ := os.ReadFile(s.Cfg.CookiesFile)
	data = ytdlp.MergeCookies(existing, data)
	rep = ytdlp.InspectCookies(data)
	if err := os.MkdirAll(filepath.Dir(s.Cfg.CookiesFile), 0o755); err != nil {
		fail(c, err)
		return
	}
	if err := os.WriteFile(s.Cfg.CookiesFile, data, 0o600); err != nil {
		fail(c, err)
		return
	}
	c.JSON(200, gin.H{"ok": true, "youtubeCookies": rep.YouTube, "twitchCookies": rep.Twitch,
		"loggedIn": rep.LoggedIn, "twitchLoggedIn": rep.TwitchLoggedIn, "warning": warning})
}

// YouTubeTestURL is a stable public video used to check YouTube access.
var YouTubeTestURL = "https://www.youtube.com/watch?v=jNQXAC9IVRw"

// youtubeTest runs a metadata probe with the current cookies/PO-token setup.
func (s *Server) youtubeTest(c *gin.Context) {
	ctx, cancel := context.WithTimeout(c.Request.Context(), 90*time.Second)
	defer cancel()
	_, cookieErr := os.Stat(s.Cfg.CookiesFile)
	cookiesUsed := s.Cfg.CookiesFile != "" && cookieErr == nil
	info, err := s.YtDlp.Probe(ctx, YouTubeTestURL, "")
	if err != nil {
		c.JSON(200, gin.H{"ok": false, "cookiesUsed": cookiesUsed, "error": ytdlp.FriendlyError(err)})
		return
	}
	c.JSON(200, gin.H{"ok": true, "cookiesUsed": cookiesUsed, "title": info.Title})
}

func (s *Server) geminiModels(c *gin.Context) {
	st, err := s.Store.GetSettings(c.Request.Context())
	if err != nil {
		fail(c, err)
		return
	}
	key := tasks.Resolve(s.Cfg, st).GeminiAPIKey
	if key == "" {
		bad(c, "Gemini API key not set")
		return
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), 20*time.Second)
	defer cancel()
	models, err := llm.ListGeminiModels(ctx, "", key)
	if err != nil {
		c.JSON(502, gin.H{"error": err.Error()})
		return
	}
	c.JSON(200, gin.H{"models": models})
}

func nonNilTargets(t []store.PublishTarget) []store.PublishTarget {
	if t == nil {
		return []store.PublishTarget{}
	}
	return t
}

// postizTest checks a Postiz URL and key (the saved ones unless overridden)
// by listing the connected channels.
func (s *Server) postizTest(c *gin.Context) {
	var in struct {
		URL string `json:"url"`
		Key string `json:"key"`
	}
	_ = c.ShouldBindJSON(&in)
	eff := s.effective(c.Request.Context())
	url, key := strings.TrimSpace(in.URL), strings.TrimSpace(in.Key)
	if url == "" {
		url = eff.PostizURL
	}
	if key == "" {
		key = eff.PostizAPIKey
	}
	pc := postiz.New(url, key)
	if !pc.Configured() {
		c.JSON(200, gin.H{"ok": false, "error": "Enter the Postiz API URL and API key first."})
		return
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), 20*time.Second)
	defer cancel()
	list, err := pc.Integrations(ctx)
	if err != nil {
		c.JSON(200, gin.H{"ok": false, "error": postiz.FriendlyError(err)})
		return
	}
	c.JSON(200, gin.H{"ok": true, "integrations": list})
}

func (s *Server) deleteCookies(c *gin.Context) {
	if s.Cfg.CookiesFile != "" {
		_ = os.Remove(s.Cfg.CookiesFile)
	}
	c.JSON(200, gin.H{"ok": true})
}
