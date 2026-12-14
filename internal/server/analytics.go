package server

import (
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"

	"ankaa-functions/internal/auth"
	"ankaa-functions/internal/model"
)

func clientIP(r *http.Request) string {
	for _, hdr := range []string{"EO-Client-IP", "X-Forwarded-For", "X-Real-IP"} {
		if v := strings.TrimSpace(r.Header.Get(hdr)); v != "" {
			if idx := strings.Index(v, ","); idx > 0 {
				v = strings.TrimSpace(v[:idx])
			}
			return v
		}
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

func (s *Server) handleRecordView(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Path string `json:"path"`
	}
	_ = decodeJSON(r, &req)
	path := strings.TrimSpace(req.Path)
	if path == "" {
		path = "/"
	}

	visitorHash := auth.HashVisitor(clientIP(r), r.UserAgent())
	var stats model.ViewStats
	err := s.pg.RPC(r.Context(), "record_page_view", map[string]string{
		"p_path":         path,
		"p_visitor_hash": visitorHash,
	}, &stats)
	if err != nil {
		handlePGError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, stats)
}

func (s *Server) handleGetViews(w http.ResponseWriter, r *http.Request) {
	path := strings.TrimSpace(r.URL.Query().Get("path"))
	stats := model.ViewStats{}

	paths := []string{"__site__"}
	if path != "" && path != "__site__" {
		paths = append(paths, path)
	}
	q := url.Values{}
	q.Set("select", "path,pv,uv")
	q.Set("path", "in.("+strings.Join(paths, ",")+")")

	var rows []model.SiteCounter
	if err := s.pg.Select(r.Context(), "site_counters", q, &rows); err != nil {
		handlePGError(w, err)
		return
	}
	for _, row := range rows {
		if row.Path == "__site__" {
			stats.SitePV = row.PV
			stats.SiteUV = row.UV
		} else if row.Path == path {
			stats.PagePV = row.PV
			stats.PageUV = row.UV
		}
	}
	writeJSON(w, http.StatusOK, stats)
}

func (s *Server) handleAdminImportViews(w http.ResponseWriter, r *http.Request) {
	var req struct {
		SitePV int64 `json:"site_pv"`
		SiteUV int64 `json:"site_uv"`
		Pages  []struct {
			Path string `json:"path"`
			PV   int64  `json:"pv"`
			UV   int64  `json:"uv"`
		} `json:"pages"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}

	now := time.Now().Format(time.RFC3339)
	counters := make([]map[string]any, 0, len(req.Pages)+1)
	if req.SitePV > 0 || req.SiteUV > 0 {
		counters = append(counters, map[string]any{
			"path":       "__site__",
			"pv":         req.SitePV,
			"uv":         req.SiteUV,
			"updated_at": now,
		})
	}

	postUpdated := 0
	for _, p := range req.Pages {
		clean := strings.TrimSpace(p.Path)
		if clean == "" || clean == "__site__" {
			continue
		}
		counters = append(counters, map[string]any{
			"path":       clean,
			"pv":         p.PV,
			"uv":         p.UV,
			"updated_at": now,
		})
		norm := normalizePermalink(clean)
		q := url.Values{}
		q.Set("permalink", "eq."+norm)
		if err := s.pg.Update(r.Context(), "posts", q, map[string]int64{"views": p.PV}, nil); err == nil {
			postUpdated++
		}
	}

	if len(counters) > 0 {
		if err := s.pg.Upsert(r.Context(), "site_counters", "path", counters, nil); err != nil {
			handlePGError(w, err)
			return
		}
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"counters_synced": len(counters),
		"posts_updated":   postUpdated,
		"site_pv":         req.SitePV,
		"site_uv":         req.SiteUV,
	})
}
