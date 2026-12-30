package server

import (
	"context"
	"encoding/json"
	"net/http"
	"net/url"
	"strings"
	"time"

	"ankaa-functions/internal/auth"
	"ankaa-functions/internal/cap"
	"ankaa-functions/internal/model"
	"ankaa-functions/internal/webauthn"
)

func (s *Server) defaultSiteConfig() model.SiteConfig {
	return model.SiteConfig{
		Name:            s.cfg.SiteName,
		Tagline:         s.cfg.SiteTagline,
		Description:     s.cfg.SiteName,
		Keywords:        "",
		Author:          s.cfg.SiteName,
		Email:           "me@crzliang.cn",
		SiteURL:         s.cfg.SiteURL,
		PostsPerPage:    10,
		LicenseName:     "CC BY-NC 4.0",
		LicenseURL:      "https://creativecommons.org/licenses/by-nc/4.0/",
		FooterExtraName: "十年之约",
		FooterExtraURL:  "https://www.foreverblog.cn/go.html",
	}
}

func defaultSocials() []model.SocialLink {
	return []model.SocialLink{
		{ID: "github", Label: "GitHub", Href: ""},
		{ID: "bilibili", Label: "Bilibili", Href: ""},
		{ID: "email", Label: "Email", Href: ""},
		{ID: "steam", Label: "Steam", Href: ""},
		{ID: "rss", Label: "RSS", Href: "/rss.xml"},
	}
}

type settingRow struct {
	Key   string          `json:"key"`
	Value json.RawMessage `json:"value"`
}

func (s *Server) loadPublicSettings(ctx context.Context) (model.SiteConfig, []model.SocialLink) {
	siteCfg := s.defaultSiteConfig()
	socials := defaultSocials()

	q := url.Values{}
	q.Set("select", "key,value")
	var rows []settingRow
	if err := s.pg.Select(ctx, "site_settings", q, &rows); err == nil {
		for _, row := range rows {
			switch row.Key {
			case "site":
				var parsed model.SiteConfig
				if json.Unmarshal(row.Value, &parsed) == nil {
					if parsed.Name != "" {
						siteCfg.Name = parsed.Name
					}
					siteCfg.Tagline = parsed.Tagline
					siteCfg.Description = parsed.Description
					siteCfg.Keywords = parsed.Keywords
					siteCfg.Author = parsed.Author
					siteCfg.Email = parsed.Email
					if parsed.SiteURL != "" {
						siteCfg.SiteURL = parsed.SiteURL
					}
					if parsed.PostsPerPage > 0 {
						siteCfg.PostsPerPage = parsed.PostsPerPage
					}
					siteCfg.LicenseName = parsed.LicenseName
					siteCfg.LicenseURL = parsed.LicenseURL
					siteCfg.FooterExtraName = parsed.FooterExtraName
					siteCfg.FooterExtraURL = parsed.FooterExtraURL
				}
			case "socials":
				var parsed []model.SocialLink
				if json.Unmarshal(row.Value, &parsed) == nil {
					socials = parsed
				}
			}
		}
	}

	return siteCfg, socials
}

func (s *Server) handleGetSettings(w http.ResponseWriter, r *http.Request) {
	siteCfg, socials := s.loadPublicSettings(r.Context())
	writeJSON(w, http.StatusOK, map[string]any{
		"site":    siteCfg,
		"socials": socials,
	})
}

func (s *Server) handleAdminSaveSiteConfig(w http.ResponseWriter, r *http.Request) {
	var in model.SiteConfig
	if err := decodeJSON(r, &in); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	if strings.TrimSpace(in.Name) == "" {
		writeError(w, http.StatusBadRequest, "站点名称不能为空")
		return
	}
	if in.PostsPerPage < 1 || in.PostsPerPage > 50 {
		in.PostsPerPage = 10
	}
	payload := map[string]any{
		"key":        "site",
		"value":      in,
		"updated_at": time.Now().Format(time.RFC3339),
	}
	var updated []settingRow
	if err := s.pg.Upsert(r.Context(), "site_settings", "key", payload, &updated); err != nil {
		handlePGError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, in)
}

func (s *Server) handleAdminSaveSocials(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Socials []model.SocialLink `json:"socials"`
	}
	if err := decodeJSON(r, &in); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	if in.Socials == nil {
		in.Socials = []model.SocialLink{}
	}
	payload := map[string]any{
		"key":        "socials",
		"value":      in.Socials,
		"updated_at": time.Now().Format(time.RFC3339),
	}
	var updated []settingRow
	if err := s.pg.Upsert(r.Context(), "site_settings", "key", payload, &updated); err != nil {
		handlePGError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"socials": in.Socials})
}

// --- Admin Auth Config (stored in site_settings key='admin_auth', empty falls back to .env) ---

type adminAuthRecord struct {
	Username     string `json:"username"`
	PasswordHash string `json:"password_hash"`
}

func (s *Server) loadAdminAuth(r *http.Request) adminAuthRecord {
	var rec adminAuthRecord
	q := url.Values{}
	q.Set("select", "key,value")
	q.Set("key", "eq.admin_auth")
	q.Set("limit", "1")
	var rows []settingRow
	if err := s.pg.Select(r.Context(), "site_settings", q, &rows); err == nil && len(rows) > 0 {
		_ = json.Unmarshal(rows[0].Value, &rec)
	}
	return rec
}

func (s *Server) handleAdminGetAuthConfig(w http.ResponseWriter, r *http.Request) {
	rec := s.loadAdminAuth(r)
	writeJSON(w, http.StatusOK, map[string]any{
		"username":            rec.Username,
		"effective_username":  firstNonEmpty(rec.Username, s.cfg.AdminUsername),
		"has_custom_password": rec.PasswordHash != "",
	})
}

func (s *Server) handleAdminSaveAuthConfig(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if err := decodeJSON(r, &in); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	rec := adminAuthRecord{
		Username: strings.TrimSpace(in.Username),
	}
	if strings.TrimSpace(in.Password) != "" {
		hash, err := auth.HashPassword(in.Password)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "hash error")
			return
		}
		rec.PasswordHash = hash
	}
	payload := map[string]any{
		"key":        "admin_auth",
		"value":      rec,
		"updated_at": time.Now().Format(time.RFC3339),
	}
	var updated []settingRow
	if err := s.pg.Upsert(r.Context(), "site_settings", "key", payload, &updated); err != nil {
		handlePGError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"username":            rec.Username,
		"effective_username":  firstNonEmpty(rec.Username, s.cfg.AdminUsername),
		"has_custom_password": rec.PasswordHash != "",
	})
}

func firstNonEmpty(a, b string) string {
	if strings.TrimSpace(a) != "" {
		return strings.TrimSpace(a)
	}
	return b
}

// --- Cap.js PoW Complexity Config (site_settings key='cap_config') ---

type capConfigRecord struct {
	Count      int `json:"count"`
	SaltSize   int `json:"salt_size"`
	Difficulty int `json:"difficulty"`
}

func normalizeCapConfig(in capConfigRecord) capConfigRecord {
	if in.Count < 1 {
		in.Count = cap.DefaultCount
	} else if in.Count > 200 {
		in.Count = 200
	}
	if in.SaltSize < 16 {
		in.SaltSize = cap.DefaultSaltSize
	} else if in.SaltSize > 64 {
		in.SaltSize = 64
	}
	if in.Difficulty < 1 {
		in.Difficulty = cap.DefaultDifficulty
	} else if in.Difficulty > 6 {
		in.Difficulty = 6
	}
	return in
}

func (s *Server) loadCapConfig(r *http.Request) capConfigRecord {
	cfg := capConfigRecord{
		Count:      cap.DefaultCount,
		SaltSize:   cap.DefaultSaltSize,
		Difficulty: cap.DefaultDifficulty,
	}
	q := url.Values{}
	q.Set("select", "key,value")
	q.Set("key", "eq.cap_config")
	q.Set("limit", "1")
	var rows []settingRow
	if err := s.pg.Select(r.Context(), "site_settings", q, &rows); err == nil && len(rows) > 0 {
		var parsed capConfigRecord
		if json.Unmarshal(rows[0].Value, &parsed) == nil {
			cfg = normalizeCapConfig(parsed)
		}
	}
	return cfg
}

func (s *Server) handleAdminGetCapConfig(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.loadCapConfig(r))
}

// handleAdminGetAllSettings fetches the entire site_settings table in ONE single PG query
// and returns site, socials, auth, totp, passkeys, and cap together.
func (s *Server) handleAdminGetAllSettings(w http.ResponseWriter, r *http.Request) {
	siteCfg := s.defaultSiteConfig()
	socials := defaultSocials()
	var authRec adminAuthRecord
	var totpRec totpRecord
	var passkeys []webauthn.Passkey
	capCfg := capConfigRecord{
		Count:      cap.DefaultCount,
		SaltSize:   cap.DefaultSaltSize,
		Difficulty: cap.DefaultDifficulty,
	}

	q := url.Values{}
	q.Set("select", "key,value")
	var rows []settingRow
	if err := s.pg.Select(r.Context(), "site_settings", q, &rows); err == nil {
		for _, row := range rows {
			switch row.Key {
			case "site":
				var parsed model.SiteConfig
				if json.Unmarshal(row.Value, &parsed) == nil {
					if parsed.Name != "" {
						siteCfg.Name = parsed.Name
					}
					siteCfg.Tagline = parsed.Tagline
					siteCfg.Description = parsed.Description
					siteCfg.Author = parsed.Author
					siteCfg.Email = parsed.Email
					if parsed.SiteURL != "" {
						siteCfg.SiteURL = parsed.SiteURL
					}
					if parsed.PostsPerPage > 0 {
						siteCfg.PostsPerPage = parsed.PostsPerPage
					}
					siteCfg.LicenseName = parsed.LicenseName
					siteCfg.LicenseURL = parsed.LicenseURL
					siteCfg.FooterExtraName = parsed.FooterExtraName
					siteCfg.FooterExtraURL = parsed.FooterExtraURL
				}
			case "socials":
				var parsed []model.SocialLink
				if json.Unmarshal(row.Value, &parsed) == nil {
					socials = parsed
				}
			case "admin_auth":
				_ = json.Unmarshal(row.Value, &authRec)
			case "admin_totp":
				_ = json.Unmarshal(row.Value, &totpRec)
			case "admin_passkeys":
				_ = json.Unmarshal(row.Value, &passkeys)
			case "cap_config":
				var parsed capConfigRecord
				if json.Unmarshal(row.Value, &parsed) == nil {
					capCfg = normalizeCapConfig(parsed)
				}
			}
		}
	}

	pkOut := make([]map[string]any, 0, len(passkeys))
	for _, pk := range passkeys {
		pkOut = append(pkOut, map[string]any{
			"id":           pk.ID,
			"name":         pk.Name,
			"alg":          pk.Alg,
			"created_at":   pk.CreatedAt,
			"last_used_at": pk.LastUsedAt,
		})
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"site":    siteCfg,
		"socials": socials,
		"auth": map[string]any{
			"username":            authRec.Username,
			"effective_username":  firstNonEmpty(authRec.Username, s.cfg.AdminUsername),
			"has_custom_password": authRec.PasswordHash != "",
		},
		"totp": map[string]any{
			"enabled": totpRec.Enabled && totpRec.Secret != "",
		},
		"passkeys": pkOut,
		"cap":      capCfg,
	})
}

func (s *Server) handleAdminSaveCapConfig(w http.ResponseWriter, r *http.Request) {
	var in capConfigRecord
	if err := decodeJSON(r, &in); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	cfg := normalizeCapConfig(in)
	payload := map[string]any{
		"key":        "cap_config",
		"value":      cfg,
		"updated_at": time.Now().Format(time.RFC3339),
	}
	var updated []settingRow
	if err := s.pg.Upsert(r.Context(), "site_settings", "key", payload, &updated); err != nil {
		handlePGError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, cfg)
}

// --- Devices ---

func (s *Server) handleListDevices(w http.ResponseWriter, r *http.Request) {
	q := url.Values{}
	q.Set("select", "*")
	q.Set("order", "sort_order.asc,id.asc")

	var devices []model.Device
	if err := s.pg.Select(r.Context(), "devices", q, &devices); err != nil {
		// Gracefully return empty list if 002_settings_devices.sql has not been applied yet
		if strings.Contains(err.Error(), "42P01") {
			writeJSON(w, http.StatusOK, map[string]any{"items": []model.Device{}})
			return
		}
		handlePGError(w, err)
		return
	}
	if devices == nil {
		devices = []model.Device{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": devices})
}

func (s *Server) handleAdminCreateDevice(w http.ResponseWriter, r *http.Request) {
	var in model.Device
	if err := decodeJSON(r, &in); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	if strings.TrimSpace(in.Title) == "" {
		writeError(w, http.StatusBadRequest, "设备名称不能为空")
		return
	}
	in.ID = 0
	var created []model.Device
	if err := s.pg.Insert(r.Context(), "devices", in, &created); err != nil {
		handlePGError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, created[0])
}

func (s *Server) handleAdminUpdateDevice(w http.ResponseWriter, r *http.Request) {
	var in model.Device
	if err := decodeJSON(r, &in); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	in.ID = 0
	q := url.Values{}
	q.Set("id", "eq."+r.PathValue("id"))
	var updated []model.Device
	if err := s.pg.Update(r.Context(), "devices", q, in, &updated); err != nil {
		handlePGError(w, err)
		return
	}
	if len(updated) == 0 {
		writeError(w, http.StatusNotFound, "device not found")
		return
	}
	writeJSON(w, http.StatusOK, updated[0])
}

func (s *Server) handleAdminDeleteDevice(w http.ResponseWriter, r *http.Request) {
	q := url.Values{}
	q.Set("id", "eq."+r.PathValue("id"))
	if err := s.pg.Delete(r.Context(), "devices", q); err != nil {
		handlePGError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"deleted": true})
}
