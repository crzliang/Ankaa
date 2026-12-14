package server

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
	"path/filepath"
	"strings"
	"time"

	"ankaa-functions/internal/r2"
)

const maxUploadBytes = 15 << 20 // 15MB

var allowedFolders = map[string]bool{
	"posts":   true,
	"movies":  true,
	"games":   true,
	"friends": true,
	"uploads": true,
}

func (s *Server) handleAdminUpload(w http.ResponseWriter, r *http.Request) {
	if !s.r2.Ready() {
		writeError(w, http.StatusServiceUnavailable, r2.ErrNotConfigured.Error())
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, maxUploadBytes+4096)
	if err := r.ParseMultipartForm(maxUploadBytes); err != nil {
		writeError(w, http.StatusBadRequest, "文件过大或表单格式无效（最大 15MB）")
		return
	}

	file, header, err := r.FormFile("file")
	if err != nil {
		writeError(w, http.StatusBadRequest, "缺少 file 字段")
		return
	}
	defer file.Close()

	data, err := io.ReadAll(io.LimitReader(file, maxUploadBytes+1))
	if err != nil {
		writeError(w, http.StatusBadRequest, "读取上传文件失败")
		return
	}
	if len(data) == 0 {
		writeError(w, http.StatusBadRequest, "上传文件为空")
		return
	}
	if len(data) > maxUploadBytes {
		writeError(w, http.StatusRequestEntityTooLarge, "文件大小超过 15MB 限制")
		return
	}

	folder := strings.ToLower(strings.TrimSpace(r.FormValue("folder")))
	if !allowedFolders[folder] {
		folder = "posts"
	}

	ext := strings.ToLower(filepath.Ext(header.Filename))
	contentType := header.Header.Get("Content-Type")
	if contentType == "" || contentType == "application/octet-stream" {
		if ext != "" {
			if byExt := mime.TypeByExtension(ext); byExt != "" {
				contentType = byExt
			}
		}
		if contentType == "" {
			contentType = http.DetectContentType(data)
		}
	}
	if ext == "" {
		if exts, _ := mime.ExtensionsByType(contentType); len(exts) > 0 {
			ext = exts[0]
		}
	}

	randBytes := make([]byte, 6)
	_, _ = rand.Read(randBytes)
	now := time.Now().UTC()
	key := fmt.Sprintf("%s/%04d/%02d/%s%s", folder, now.Year(), now.Month(), hex.EncodeToString(randBytes), ext)

	publicURL, err := s.r2.Upload(r.Context(), key, contentType, data)
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}

	writeJSON(w, http.StatusCreated, map[string]any{
		"key":          key,
		"url":          publicURL,
		"size":         len(data),
		"content_type": contentType,
		"filename":     header.Filename,
	})
}

func (s *Server) handleAdminListMedia(w http.ResponseWriter, r *http.Request) {
	if !s.r2.Ready() {
		writeJSON(w, http.StatusOK, map[string]any{
			"configured": false,
			"items":      []r2.ObjectInfo{},
		})
		return
	}
	prefix := strings.TrimSpace(r.URL.Query().Get("prefix"))
	items, err := s.r2.List(r.Context(), prefix, 1000)
	if err != nil {
		if errors.Is(err, r2.ErrNotConfigured) {
			writeJSON(w, http.StatusOK, map[string]any{"configured": false, "items": []r2.ObjectInfo{}})
			return
		}
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"configured": true,
		"items":      items,
	})
}

func (s *Server) handleAdminDeleteMedia(w http.ResponseWriter, r *http.Request) {
	if !s.r2.Ready() {
		writeError(w, http.StatusServiceUnavailable, r2.ErrNotConfigured.Error())
		return
	}
	key := strings.TrimSpace(r.URL.Query().Get("key"))
	if key == "" {
		writeError(w, http.StatusBadRequest, "missing key")
		return
	}
	if err := s.r2.Delete(r.Context(), key); err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"deleted": true})
}

// handleServeMedia proxies private/public R2 objects through EdgeOne CDN with immutable caching.
func (s *Server) handleServeMedia(w http.ResponseWriter, r *http.Request) {
	if !s.r2.Ready() {
		writeError(w, http.StatusServiceUnavailable, r2.ErrNotConfigured.Error())
		return
	}
	key := strings.TrimLeft(r.PathValue("key"), "/")
	if key == "" || strings.Contains(key, "..") {
		writeError(w, http.StatusBadRequest, "invalid media key")
		return
	}

	resp, err := s.r2.Get(r.Context(), key, r.Header.Get("If-None-Match"))
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusNotModified {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	if resp.StatusCode == http.StatusNotFound {
		writeError(w, http.StatusNotFound, "media not found")
		return
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		writeError(w, http.StatusBadGateway, fmt.Sprintf("R2 get failed (%d)", resp.StatusCode))
		return
	}

	if ct := resp.Header.Get("Content-Type"); ct != "" {
		w.Header().Set("Content-Type", ct)
	}
	if etag := resp.Header.Get("ETag"); etag != "" {
		w.Header().Set("ETag", etag)
	}
	if cl := resp.Header.Get("Content-Length"); cl != "" {
		w.Header().Set("Content-Length", cl)
	}
	// Uploaded filenames are random and immutable -> safe for 1-year EdgeOne CDN & browser cache
	w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	w.Header().Set("CDN-Cache-Control", "public, max-age=31536000")
	w.WriteHeader(http.StatusOK)
	_, _ = io.Copy(w, resp.Body)
}
