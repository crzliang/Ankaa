package server_test

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"ankaa-functions/internal/auth"
	"ankaa-functions/internal/cap"
	"ankaa-functions/internal/config"
	"ankaa-functions/internal/pgclient"
	"ankaa-functions/internal/server"
)

func TestHealthAndAdminAuth(t *testing.T) {
	pwHash, err := auth.HashPassword("secret123")
	if err != nil {
		t.Fatalf("hash password: %v", err)
	}

	mockPG := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("apikey") != "sk_test_key" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		switch {
		case r.Method == http.MethodGet && strings.HasPrefix(r.URL.Path, "/posts"):
			w.Header().Set("Content-Range", "0-0/1")
			_ = json.NewEncoder(w).Encode([]map[string]any{
				{
					"id":            1,
					"title":         "加密测试文章",
					"permalink":     "/archives/10001/",
					"description":   "摘要",
					"content":       "# 秘密正文",
					"category":      "随笔",
					"tags":          []string{"Go", "EdgeOne"},
					"published_at":  "2026-07-15T12:00:00Z",
					"draft":         false,
					"pin":           1,
					"ai":            true,
					"ai_note":       "AI 辅助",
					"password_hash": pwHash,
					"views":         42,
				},
			})
		case r.Method == http.MethodPost && r.URL.Path == "/rpc/record_page_view":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"site_pv": 100,
				"site_uv": 20,
				"page_pv": 43,
				"page_uv": 12,
			})
		default:
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte("[]"))
		}
	}))
	defer mockPG.Close()

	cfg := config.Config{
		PGDataAPIURL:  mockPG.URL,
		PGSecretKey:   "sk_test_key",
		AdminUsername: "admin",
		AdminPassword: "super-password",
		JWTSecret:     "test-jwt-secret",
		SiteURL:       "https://blog.crzliang.cn",
		SiteName:      "crzliang",
	}
	h := server.NewHandlerWithClient(cfg, pgclient.New(mockPG.URL, "sk_test_key"))

	// 1. Health check
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/health", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 health, got %d", rec.Code)
	}

	// 2. Encrypted post should hide content on GET
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/posts/by-permalink?permalink=/archives/10001/", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 post detail, got %d: %s", rec.Code, rec.Body.String())
	}
	if strings.Contains(rec.Body.String(), "秘密正文") {
		t.Fatalf("encrypted post leaked content: %s", rec.Body.String())
	}

	// 3. Unlock with wrong password -> 403
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/posts/unlock", bytes.NewBufferString(`{"permalink":"/archives/10001/","password":"wrong"}`)))
	if rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 on wrong password, got %d", rec.Code)
	}

	// 4. Unlock with right password -> 200 with content
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/posts/unlock", bytes.NewBufferString(`{"permalink":"/archives/10001/","password":"secret123"}`)))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "秘密正文") {
		t.Fatalf("expected unlocked content, got %d: %s", rec.Code, rec.Body.String())
	}

	// 5. Record PV/UV
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/views", bytes.NewBufferString(`{"path":"/archives/10001/"}`)))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"site_pv":100`) {
		t.Fatalf("expected view stats, got %d: %s", rec.Code, rec.Body.String())
	}

	// 6. Admin auth flow (with Cap PoW verification)
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/admin/me", nil))
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 without token, got %d", rec.Code)
	}

	// Login without cap_token must fail with 400
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/admin/login", bytes.NewBufferString(`{"username":"admin","password":"super-password"}`)))
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 without cap_token, got %d", rec.Code)
	}

	// Request Cap challenge -> solve -> redeem -> login
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/cap/challenge", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 cap challenge, got %d", rec.Code)
	}
	var ch cap.ChallengeResponse
	_ = json.Unmarshal(rec.Body.Bytes(), &ch)
	solutions := make([]int64, ch.Challenge.C)
	for i := 1; i <= ch.Challenge.C; i++ {
		salt := cap.PRNG(fmt.Sprintf("%s%d", ch.Token, i), ch.Challenge.S)
		target := cap.PRNG(fmt.Sprintf("%s%dd", ch.Token, i), ch.Challenge.D)
		for nonce := int64(0); ; nonce++ {
			sum := sha256.Sum256([]byte(salt + strconv.FormatInt(nonce, 10)))
			if strings.HasPrefix(hex.EncodeToString(sum[:]), target) {
				solutions[i-1] = nonce
				break
			}
		}
	}
	redeemBody, _ := json.Marshal(map[string]any{"token": ch.Token, "solutions": solutions})
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/cap/redeem", bytes.NewReader(redeemBody)))
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 cap redeem, got %d: %s", rec.Code, rec.Body.String())
	}
	var redeemed cap.RedeemResponse
	_ = json.Unmarshal(rec.Body.Bytes(), &redeemed)

	loginBody, _ := json.Marshal(map[string]string{
		"username":  "admin",
		"password":  "super-password",
		"cap_token": redeemed.Token,
	})
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/admin/login", bytes.NewReader(loginBody)))
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 login, got %d: %s", rec.Code, rec.Body.String())
	}
	var loginResp struct {
		Token string `json:"token"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &loginResp)
	if loginResp.Token == "" {
		t.Fatal("expected non-empty JWT token")
	}

	req := httptest.NewRequest(http.MethodGet, "/api/admin/me", nil)
	req.Header.Set("Authorization", "Bearer "+loginResp.Token)
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 on /api/admin/me with token, got %d", rec.Code)
	}
}
