package server

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"ankaa-functions/internal/auth"
	"ankaa-functions/internal/config"
)

func TestParseFlexibleTime(t *testing.T) {
	cst := time.FixedZone("CST", 8*3600)
	tests := []struct {
		name  string
		input string
		want  time.Time
	}{
		{"datetime-local minutes", "2026-12-27T19:30", time.Date(2026, 12, 27, 19, 30, 0, 0, cst)},
		{"datetime-local seconds", "2026-12-27T19:30:45", time.Date(2026, 12, 27, 19, 30, 45, 0, cst)},
		{"space separated seconds", "2026-12-27 19:30:45", time.Date(2026, 12, 27, 19, 30, 45, 0, cst)},
		{"space separated minutes", "2026-12-27 19:30", time.Date(2026, 12, 27, 19, 30, 0, 0, cst)},
		{"date only", "2026-12-27", time.Date(2026, 12, 27, 0, 0, 0, 0, cst)},
		{"rfc3339 utc", "2026-12-27T11:30:00Z", time.Date(2026, 12, 27, 11, 30, 0, 0, time.UTC)},
		{"rfc3339 cst", "2026-12-27T19:30:00+08:00", time.Date(2026, 12, 27, 19, 30, 0, 0, cst)},
		{"rfc3339 fractional", "2026-12-27T11:30:00.5Z", time.Date(2026, 12, 27, 11, 30, 0, 500000000, time.UTC)},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := parseFlexibleTime(tt.input)
			if err != nil {
				t.Fatalf("parseFlexibleTime(%q) returned error: %v", tt.input, err)
			}
			if !got.Equal(tt.want) {
				t.Fatalf("parseFlexibleTime(%q) = %s, want %s", tt.input, got.Format(time.RFC3339Nano), tt.want.Format(time.RFC3339Nano))
			}
		})
	}
}

func TestParseFlexibleTimeRejectsInvalidInput(t *testing.T) {
	for _, input := range []string{"", "not-a-time", "2026-13-27T19:30", "2026-12-27T25:30"} {
		if _, err := parseFlexibleTime(input); err == nil {
			t.Fatalf("parseFlexibleTime(%q) succeeded, want error", input)
		}
	}
}

func TestAdminPostUpsertPersistsDatetimeLocalPublishedAt(t *testing.T) {
	tests := []struct {
		name       string
		method     string
		path       string
		wantQuery  string
		wantStatus int
	}{
		{"create", http.MethodPost, "/api/admin/posts", "", http.StatusCreated},
		{"update", http.MethodPut, "/api/admin/posts/7", "eq.7", http.StatusOK},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var captured map[string]any
			var capturedID string
			mockPG := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				capturedID = r.URL.Query().Get("id")
				if err := json.NewDecoder(r.Body).Decode(&captured); err != nil {
					http.Error(w, err.Error(), http.StatusBadRequest)
					return
				}
				w.Header().Set("Content-Type", "application/json")
				_ = json.NewEncoder(w).Encode([]map[string]any{{
					"id":           7,
					"title":        "测试文章",
					"permalink":    "/archives/test/",
					"published_at": captured["published_at"],
					"updated_at":   captured["updated_at"],
					"tags":         []string{},
				}})
			}))
			defer mockPG.Close()

			cfg := config.Config{
				PGDataAPIURL: mockPG.URL,
				PGSecretKey:  "sk_test_key",
				JWTSecret:    "test-jwt-secret",
			}
			h := NewHandler(cfg)
			token, err := auth.SignToken(cfg.JWTSecret, "admin", time.Hour)
			if err != nil {
				t.Fatalf("sign token: %v", err)
			}
			payload := map[string]any{
				"title":        "测试文章",
				"permalink":    "/archives/test/",
				"description":  "",
				"content":      "正文",
				"category":     "随笔",
				"tags":         []string{},
				"published_at": "2026-12-27T19:30",
				"draft":        false,
				"pin":          0,
				"ai":           false,
				"ai_note":      "",
			}
			body, _ := json.Marshal(payload)
			req := httptest.NewRequest(tt.method, tt.path, bytes.NewReader(body))
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set("Authorization", "Bearer "+token)
			rec := httptest.NewRecorder()
			h.ServeHTTP(rec, req)

			if rec.Code != tt.wantStatus {
				t.Fatalf("status = %d, want %d: %s", rec.Code, tt.wantStatus, rec.Body.String())
			}
			if capturedID != tt.wantQuery {
				t.Fatalf("PG id query = %q, want %q", capturedID, tt.wantQuery)
			}
			if got, want := captured["published_at"], "2026-12-27T19:30:00+08:00"; got != want {
				t.Fatalf("PG published_at = %#v, want %q", got, want)
			}
			var resp map[string]any
			if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
				t.Fatalf("decode response: %v", err)
			}
			if got, want := resp["published_at"], "2026-12-27T19:30:00+08:00"; got != want {
				t.Fatalf("response published_at = %#v, want %q", got, want)
			}
		})
	}
}

func TestAdminPostUpsertRejectsInvalidPublishedAt(t *testing.T) {
	tests := []struct {
		name   string
		method string
		path   string
	}{
		{"create", http.MethodPost, "/api/admin/posts"},
		{"update", http.MethodPut, "/api/admin/posts/7"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			pgCalled := false
			mockPG := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				pgCalled = true
				w.Header().Set("Content-Type", "application/json")
				_, _ = w.Write([]byte("[]"))
			}))
			defer mockPG.Close()

			cfg := config.Config{
				PGDataAPIURL: mockPG.URL,
				PGSecretKey:  "sk_test_key",
				JWTSecret:    "test-jwt-secret",
			}
			h := NewHandler(cfg)
			token, err := auth.SignToken(cfg.JWTSecret, "admin", time.Hour)
			if err != nil {
				t.Fatalf("sign token: %v", err)
			}
			body := []byte(`{"title":"测试文章","published_at":"not-a-time"}`)
			req := httptest.NewRequest(tt.method, tt.path, bytes.NewReader(body))
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set("Authorization", "Bearer "+token)
			rec := httptest.NewRecorder()
			h.ServeHTTP(rec, req)

			if rec.Code != http.StatusBadRequest {
				t.Fatalf("status = %d, want 400: %s", rec.Code, rec.Body.String())
			}
			if pgCalled {
				t.Fatal("PG was called for an invalid published_at")
			}
		})
	}
}
