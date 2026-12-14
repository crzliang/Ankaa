package server

import (
	"net"
	"net/http"
	"net/url"
	"strings"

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
