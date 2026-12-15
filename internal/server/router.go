package server

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"ankaa-functions/internal/auth"
	"ankaa-functions/internal/cache"
	"ankaa-functions/internal/cap"
	"ankaa-functions/internal/config"
	"ankaa-functions/internal/pgclient"
	"ankaa-functions/internal/r2"
	"ankaa-functions/internal/webauthn"
)

type Server struct {
	cfg      config.Config
	pg       *pgclient.Client
	r2       *r2.Client
	cap      *cap.Service
	webauthn *webauthn.Service
	cache    *cache.Store
	mux      *http.ServeMux
}

func NewHandler(cfg config.Config) http.Handler {
	return NewHandlerWithClient(cfg, pgclient.New(cfg.PGDataAPIURL, cfg.PGSecretKey))
}

func NewHandlerWithClient(cfg config.Config, pg *pgclient.Client) http.Handler {
	s := &Server{
		cfg:      cfg,
		pg:       pg,
		r2:       r2.New(cfg.R2Endpoint, cfg.R2Bucket, cfg.R2AccessKeyID, cfg.R2SecretKey, cfg.R2PublicURL),
		cap:      cap.New(cfg.JWTSecret),
		webauthn: webauthn.New(cfg.JWTSecret),
		cache:    cache.New(256),
		mux:      http.NewServeMux(),
	}
	s.registerRoutes()
	return s.withMiddleware(s.mux)
}

func (s *Server) registerRoutes() {
	// Health & Overview
	s.mux.HandleFunc("GET /api/health", s.handleHealth)
	s.mux.HandleFunc("GET /api/home", s.cached(30*time.Minute, s.handleHome))
	s.mux.HandleFunc("GET /api/overview", s.cached(10*time.Minute, s.handleOverview))

	// Posts & Discovery
	s.mux.HandleFunc("GET /api/posts", s.cached(30*time.Minute, s.handleListPosts))
	s.mux.HandleFunc("GET /api/posts/by-permalink", s.cached(30*time.Minute, s.handleGetPostByPermalink))
	s.mux.HandleFunc("POST /api/posts/unlock", s.handleUnlockPost)
	s.mux.HandleFunc("GET /api/posts/timeline", s.cached(30*time.Minute, s.handleTimeline))
	s.mux.HandleFunc("GET /api/categories", s.cached(30*time.Minute, s.handleCategories))
	s.mux.HandleFunc("GET /api/tags", s.cached(30*time.Minute, s.handleTags))
	s.mux.HandleFunc("GET /api/search", s.handleSearch)
	s.mux.HandleFunc("GET /api/rss.xml", s.cached(60*time.Minute, s.handleRSS))

	// Analytics (PV / UV)
	s.mux.HandleFunc("POST /api/views", s.handleRecordView)
	s.mux.HandleFunc("GET /api/views", s.handleGetViews)

	// Collections (Movies, Games, Friends, Travel, Pages, Settings, Devices)
	s.mux.HandleFunc("GET /api/movies", s.cached(60*time.Minute, s.handleListMovies))
	s.mux.HandleFunc("GET /api/games", s.cached(60*time.Minute, s.handleListGames))
	s.mux.HandleFunc("GET /api/friends", s.cached(60*time.Minute, s.handleListFriends))
	s.mux.HandleFunc("GET /api/travel", s.cached(60*time.Minute, s.handleListTravel))
	s.mux.HandleFunc("GET /api/pages/{slug}", s.cached(60*time.Minute, s.handleGetPage))
	s.mux.HandleFunc("GET /api/settings", s.cached(30*time.Minute, s.handleGetSettings))
	s.mux.HandleFunc("GET /api/devices", s.cached(60*time.Minute, s.handleListDevices))
	s.mux.HandleFunc("GET /api/media/{key...}", s.handleServeMedia)

	// Cap PoW CAPTCHA
	s.mux.HandleFunc("POST /api/cap/challenge", s.handleCapChallenge)
	s.mux.HandleFunc("POST /api/cap/redeem", s.handleCapRedeem)

	// Admin Auth (Password + Cap + TOTP + Passkeys)
	s.mux.HandleFunc("GET /api/admin/auth-methods", s.handleAuthMethods)
	s.mux.HandleFunc("POST /api/admin/login", s.handleAdminLogin)
	s.mux.HandleFunc("POST /api/admin/login/totp", s.handleAdminLoginTOTP)
	s.mux.HandleFunc("POST /api/admin/passkeys/login/options", s.handlePasskeyLoginOptions)
	s.mux.HandleFunc("POST /api/admin/passkeys/login/verify", s.handlePasskeyLoginVerify)
	s.mux.HandleFunc("GET /api/admin/me", s.requireAdmin(s.handleAdminMe))
	s.mux.HandleFunc("GET /api/admin/counts", s.requireAdmin(s.handleAdminCounts))

	// Admin TOTP & Passkey Management
	s.mux.HandleFunc("GET /api/admin/auth/totp", s.requireAdmin(s.handleAdminGetTOTP))
	s.mux.HandleFunc("POST /api/admin/auth/totp/setup", s.requireAdmin(s.handleAdminSetupTOTP))
	s.mux.HandleFunc("POST /api/admin/auth/totp/enable", s.requireAdmin(s.handleAdminEnableTOTP))
	s.mux.HandleFunc("POST /api/admin/auth/totp/disable", s.requireAdmin(s.handleAdminDisableTOTP))
	s.mux.HandleFunc("GET /api/admin/passkeys", s.requireAdmin(s.handleAdminListPasskeys))
	s.mux.HandleFunc("POST /api/admin/passkeys/register/options", s.requireAdmin(s.handlePasskeyRegisterOptions))
	s.mux.HandleFunc("POST /api/admin/passkeys/register/verify", s.requireAdmin(s.handlePasskeyRegisterVerify))
	s.mux.HandleFunc("DELETE /api/admin/passkeys/{id}", s.requireAdmin(s.handleAdminDeletePasskey))

	// Admin Posts
	s.mux.HandleFunc("GET /api/admin/posts", s.requireAdmin(s.handleAdminListPosts))
	s.mux.HandleFunc("GET /api/admin/posts/{id}", s.requireAdmin(s.handleAdminGetPost))
	s.mux.HandleFunc("POST /api/admin/posts", s.requireAdmin(s.handleAdminCreatePost))
	s.mux.HandleFunc("PUT /api/admin/posts/{id}", s.requireAdmin(s.handleAdminUpdatePost))
	s.mux.HandleFunc("DELETE /api/admin/posts/{id}", s.requireAdmin(s.handleAdminDeletePost))

	// Admin Movies
	s.mux.HandleFunc("POST /api/admin/movies", s.requireAdmin(s.handleAdminCreateMovie))
	s.mux.HandleFunc("PUT /api/admin/movies/{id}", s.requireAdmin(s.handleAdminUpdateMovie))
	s.mux.HandleFunc("DELETE /api/admin/movies/{id}", s.requireAdmin(s.handleAdminDeleteMovie))

	// Admin Games
	s.mux.HandleFunc("POST /api/admin/games", s.requireAdmin(s.handleAdminCreateGame))
	s.mux.HandleFunc("PUT /api/admin/games/{id}", s.requireAdmin(s.handleAdminUpdateGame))
	s.mux.HandleFunc("DELETE /api/admin/games/{id}", s.requireAdmin(s.handleAdminDeleteGame))

	// Admin Friends
	s.mux.HandleFunc("POST /api/admin/friend-groups", s.requireAdmin(s.handleAdminCreateFriendGroup))
	s.mux.HandleFunc("PUT /api/admin/friend-groups/{id}", s.requireAdmin(s.handleAdminUpdateFriendGroup))
	s.mux.HandleFunc("DELETE /api/admin/friend-groups/{id}", s.requireAdmin(s.handleAdminDeleteFriendGroup))
	s.mux.HandleFunc("POST /api/admin/friends", s.requireAdmin(s.handleAdminCreateFriend))
	s.mux.HandleFunc("PUT /api/admin/friends/{id}", s.requireAdmin(s.handleAdminUpdateFriend))
	s.mux.HandleFunc("DELETE /api/admin/friends/{id}", s.requireAdmin(s.handleAdminDeleteFriend))

	// Admin Travel
	s.mux.HandleFunc("POST /api/admin/travel", s.requireAdmin(s.handleAdminCreateTravel))
	s.mux.HandleFunc("PUT /api/admin/travel/{id}", s.requireAdmin(s.handleAdminUpdateTravel))
	s.mux.HandleFunc("DELETE /api/admin/travel/{id}", s.requireAdmin(s.handleAdminDeleteTravel))

	// Admin Pages
	s.mux.HandleFunc("PUT /api/admin/pages/{slug}", s.requireAdmin(s.handleAdminUpsertPage))

	// Admin Settings & Devices
	s.mux.HandleFunc("GET /api/admin/settings/all", s.requireAdmin(s.handleAdminGetAllSettings))
	s.mux.HandleFunc("PUT /api/admin/settings/site", s.requireAdmin(s.handleAdminSaveSiteConfig))
	s.mux.HandleFunc("PUT /api/admin/settings/socials", s.requireAdmin(s.handleAdminSaveSocials))
	s.mux.HandleFunc("GET /api/admin/settings/auth", s.requireAdmin(s.handleAdminGetAuthConfig))
	s.mux.HandleFunc("PUT /api/admin/settings/auth", s.requireAdmin(s.handleAdminSaveAuthConfig))
	s.mux.HandleFunc("GET /api/admin/settings/cap", s.requireAdmin(s.handleAdminGetCapConfig))
	s.mux.HandleFunc("PUT /api/admin/settings/cap", s.requireAdmin(s.handleAdminSaveCapConfig))
	s.mux.HandleFunc("POST /api/admin/views/import", s.requireAdmin(s.handleAdminImportViews))
	s.mux.HandleFunc("POST /api/admin/devices", s.requireAdmin(s.handleAdminCreateDevice))
	s.mux.HandleFunc("PUT /api/admin/devices/{id}", s.requireAdmin(s.handleAdminUpdateDevice))
	s.mux.HandleFunc("DELETE /api/admin/devices/{id}", s.requireAdmin(s.handleAdminDeleteDevice))

	// Admin Media (Cloudflare R2)
	s.mux.HandleFunc("POST /api/admin/upload", s.requireAdmin(s.handleAdminUpload))
	s.mux.HandleFunc("GET /api/admin/media", s.requireAdmin(s.handleAdminListMedia))
	s.mux.HandleFunc("DELETE /api/admin/media", s.requireAdmin(s.handleAdminDeleteMedia))
}

func (s *Server) withMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origin := s.cfg.AllowedOrigin
		if origin == "" {
			origin = "*"
		}
		w.Header().Set("Access-Control-Allow-Origin", origin)
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		// Normalize paths when EdgeOne strips or preserves /api prefix
		if !strings.HasPrefix(r.URL.Path, "/api/") && r.URL.Path != "/api" {
			r2 := r.Clone(r.Context())
			r2.URL.Path = "/api/" + strings.TrimLeft(r.URL.Path, "/")
			next.ServeHTTP(w, r2)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) requireAdmin(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		hdr := r.Header.Get("Authorization")
		if !strings.HasPrefix(hdr, "Bearer ") {
			writeError(w, http.StatusUnauthorized, "unauthorized")
			return
		}
		token := strings.TrimSpace(strings.TrimPrefix(hdr, "Bearer "))
		if _, err := auth.VerifyToken(s.cfg.JWTSecret, token); err != nil {
			writeError(w, http.StatusUnauthorized, "invalid or expired token")
			return
		}
		// Automatically invalidate public API cache on any admin write
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			s.cache.Clear()
		}
		next(w, r)
	}
}

type responseRecorder struct {
	header http.Header
	code   int
	buf    bytes.Buffer
}

func (rr *responseRecorder) Header() http.Header         { return rr.header }
func (rr *responseRecorder) WriteHeader(statusCode int)  { rr.code = statusCode }
func (rr *responseRecorder) Write(b []byte) (int, error) { return rr.buf.Write(b) }

func (s *Server) cached(ttl time.Duration, next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Has("_t") || strings.Contains(r.Header.Get("Cache-Control"), "no-cache") {
			w.Header().Set("Cache-Control", "no-store")
			w.Header().Set("X-Cache", "BYPASS")
			next(w, r)
			return
		}

		key := r.URL.RequestURI()
		sec := int(ttl.Seconds())
		cc := fmt.Sprintf("public, max-age=0, s-maxage=%d, stale-while-revalidate=86400", sec)

		if entry, ok := s.cache.Get(key); ok {
			if entry.ContentType != "" {
				w.Header().Set("Content-Type", entry.ContentType)
			}
			w.Header().Set("Cache-Control", cc)
			w.Header().Set("X-Cache", "HIT")
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write(entry.Body)
			return
		}

		rr := &responseRecorder{header: make(http.Header), code: http.StatusOK}
		next(rr, r)

		for k, vals := range rr.header {
			for _, v := range vals {
				w.Header().Add(k, v)
			}
		}
		if rr.code == http.StatusOK {
			s.cache.Set(key, rr.buf.Bytes(), rr.header.Get("Content-Type"), ttl)
			w.Header().Set("Cache-Control", cc)
			w.Header().Set("X-Cache", "MISS")
		}
		w.WriteHeader(rr.code)
		_, _ = w.Write(rr.buf.Bytes())
	}
}

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"status":        "ok",
		"pg_configured": s.pg.Ready(),
		"r2_configured": s.r2.Ready(),
		"site":          s.cfg.SiteName,
	})
}

func writeJSON(w http.ResponseWriter, status int, data any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(data)
}

func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

func handlePGError(w http.ResponseWriter, err error) {
	if errors.Is(err, pgclient.ErrNotConfigured) {
		writeError(w, http.StatusServiceUnavailable, err.Error())
		return
	}
	var apiErr *pgclient.APIError
	if errors.As(err, &apiErr) {
		status := http.StatusBadGateway
		if apiErr.Status == http.StatusConflict {
			status = http.StatusConflict
		} else if apiErr.Status == http.StatusBadRequest {
			status = http.StatusBadRequest
		}
		writeError(w, status, apiErr.Error())
		return
	}
	writeError(w, http.StatusInternalServerError, err.Error())
}

func decodeJSON(r *http.Request, dst any) error {
	defer r.Body.Close()
	body, err := io.ReadAll(io.LimitReader(r.Body, 4<<20)) // 4MB max
	if err != nil {
		return err
	}
	if len(body) == 0 {
		return errors.New("empty request body")
	}
	return json.Unmarshal(body, dst)
}
