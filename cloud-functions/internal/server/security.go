package server

import (
	"encoding/json"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"

	"ankaa-functions/internal/auth"
	"ankaa-functions/internal/totp"
	"ankaa-functions/internal/webauthn"
)

type totpRecord struct {
	Enabled bool   `json:"enabled"`
	Secret  string `json:"secret"`
}

func (s *Server) loadTOTP(r *http.Request) totpRecord {
	var rec totpRecord
	q := url.Values{}
	q.Set("select", "key,value")
	q.Set("key", "eq.admin_totp")
	q.Set("limit", "1")
	var rows []settingRow
	if err := s.pg.Select(r.Context(), "site_settings", q, &rows); err == nil && len(rows) > 0 {
		_ = json.Unmarshal(rows[0].Value, &rec)
	}
	return rec
}

func (s *Server) saveTOTP(r *http.Request, rec totpRecord) error {
	payload := map[string]any{
		"key":        "admin_totp",
		"value":      rec,
		"updated_at": time.Now().Format(time.RFC3339),
	}
	var updated []settingRow
	return s.pg.Upsert(r.Context(), "site_settings", "key", payload, &updated)
}

func (s *Server) loadPasskeys(r *http.Request) []webauthn.Passkey {
	var list []webauthn.Passkey
	q := url.Values{}
	q.Set("select", "key,value")
	q.Set("key", "eq.admin_passkeys")
	q.Set("limit", "1")
	var rows []settingRow
	if err := s.pg.Select(r.Context(), "site_settings", q, &rows); err == nil && len(rows) > 0 {
		_ = json.Unmarshal(rows[0].Value, &list)
	}
	if list == nil {
		list = []webauthn.Passkey{}
	}
	return list
}

func (s *Server) savePasskeys(r *http.Request, list []webauthn.Passkey) error {
	if list == nil {
		list = []webauthn.Passkey{}
	}
	payload := map[string]any{
		"key":        "admin_passkeys",
		"value":      list,
		"updated_at": time.Now().Format(time.RFC3339),
	}
	var updated []settingRow
	return s.pg.Upsert(r.Context(), "site_settings", "key", payload, &updated)
}

func requestRPID(r *http.Request) string {
	// Prefer Origin header hostname so Vite proxy (localhost:5173 -> localhost:9090) matches browser rpId
	if origin := strings.TrimSpace(r.Header.Get("Origin")); origin != "" {
		if u, err := url.Parse(origin); err == nil && u.Hostname() != "" {
			return u.Hostname()
		}
	}
	host := strings.TrimSpace(r.Header.Get("X-Forwarded-Host"))
	if host == "" {
		host = r.Host
	}
	if h, _, err := net.SplitHostPort(host); err == nil && h != "" {
		return h
	}
	return host
}

// Public: report available secondary/passwordless auth methods on login page
func (s *Server) handleAuthMethods(w http.ResponseWriter, r *http.Request) {
	t := s.loadTOTP(r)
	pks := s.loadPasskeys(r)
	writeJSON(w, http.StatusOK, map[string]any{
		"totp_enabled":    t.Enabled && t.Secret != "",
		"passkey_enabled": len(pks) > 0,
	})
}

// --- TOTP ---

func (s *Server) handleAdminLoginTOTP(w http.ResponseWriter, r *http.Request) {
	var req struct {
		PendingToken string `json:"pending_token"`
		Code         string `json:"code"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	claims, err := auth.VerifyToken("totp-pending:"+s.cfg.JWTSecret, req.PendingToken)
	if err != nil {
		writeError(w, http.StatusUnauthorized, "登录会话已过期，请重新输入密码")
		return
	}
	rec := s.loadTOTP(r)
	if !rec.Enabled || rec.Secret == "" {
		writeError(w, http.StatusBadRequest, "未启用 TOTP")
		return
	}
	if !totp.Verify(rec.Secret, req.Code, time.Now()) {
		writeError(w, http.StatusUnauthorized, "动态验证码错误")
		return
	}
	token, err := auth.SignToken(s.cfg.JWTSecret, claims.Sub, 7*24*time.Hour)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to sign token")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"token":    token,
		"username": claims.Sub,
	})
}

func (s *Server) handleAdminGetTOTP(w http.ResponseWriter, r *http.Request) {
	rec := s.loadTOTP(r)
	writeJSON(w, http.StatusOK, map[string]any{
		"enabled": rec.Enabled && rec.Secret != "",
	})
}

func (s *Server) handleAdminSetupTOTP(w http.ResponseWriter, r *http.Request) {
	secret, err := totp.GenerateSecret()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to generate secret")
		return
	}
	dbAuth := s.loadAdminAuth(r)
	account := firstNonEmpty(dbAuth.Username, s.cfg.AdminUsername)
	issuer := s.cfg.SiteName
	if issuer == "" {
		issuer = "Ankaa"
	}
	writeJSON(w, http.StatusOK, map[string]string{
		"secret":      secret,
		"otpauth_url": totp.OTPAuthURL(issuer, account, secret),
	})
}

func (s *Server) handleAdminEnableTOTP(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Secret string `json:"secret"`
		Code   string `json:"code"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	if strings.TrimSpace(req.Secret) == "" || !totp.Verify(req.Secret, req.Code, time.Now()) {
		writeError(w, http.StatusBadRequest, "验证码不正确，请确认手机时间与密钥")
		return
	}
	if err := s.saveTOTP(r, totpRecord{Enabled: true, Secret: strings.TrimSpace(req.Secret)}); err != nil {
		handlePGError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"enabled": true})
}

func (s *Server) handleAdminDisableTOTP(w http.ResponseWriter, r *http.Request) {
	if err := s.saveTOTP(r, totpRecord{Enabled: false, Secret: ""}); err != nil {
		handlePGError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"enabled": false})
}

// --- Passkeys (WebAuthn) ---

func (s *Server) handleAdminListPasskeys(w http.ResponseWriter, r *http.Request) {
	list := s.loadPasskeys(r)
	out := make([]map[string]any, 0, len(list))
	for _, pk := range list {
		out = append(out, map[string]any{
			"id":           pk.ID,
			"name":         pk.Name,
			"alg":          pk.Alg,
			"created_at":   pk.CreatedAt,
			"last_used_at": pk.LastUsedAt,
		})
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": out})
}

func (s *Server) handlePasskeyRegisterOptions(w http.ResponseWriter, r *http.Request) {
	rpID := requestRPID(r)
	ch, tok, err := s.webauthn.IssueChallenge("reg", rpID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to issue challenge")
		return
	}
	dbAuth := s.loadAdminAuth(r)
	userName := firstNonEmpty(dbAuth.Username, s.cfg.AdminUsername)
	existing := s.loadPasskeys(r)
	exclude := make([]map[string]string, 0, len(existing))
	for _, pk := range existing {
		exclude = append(exclude, map[string]string{
			"type": "public-key",
			"id":   pk.ID,
		})
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"challenge_token": tok,
		"publicKey": map[string]any{
			"challenge": ch,
			"rp": map[string]string{
				"name": s.cfg.SiteName,
				"id":   rpID,
			},
			"user": map[string]string{
				"id":          "YW5rYWEtYWRtaW4", // base64url("ankaa-admin")
				"name":        userName,
				"displayName": userName,
			},
			"pubKeyCredParams": []map[string]any{
				{"type": "public-key", "alg": -7},   // ES256
				{"type": "public-key", "alg": -257}, // RS256
			},
			"excludeCredentials": exclude,
			"authenticatorSelection": map[string]string{
				"residentKey":      "preferred",
				"userVerification": "preferred",
			},
			"timeout": 60000,
		},
	})
}

func (s *Server) handlePasskeyRegisterVerify(w http.ResponseWriter, r *http.Request) {
	var req struct {
		ChallengeToken string `json:"challenge_token"`
		Name           string `json:"name"`
		ID             string `json:"id"`
		ClientDataJSON string `json:"clientDataJSON"`
		PublicKey      string `json:"publicKey"`
		Alg            int    `json:"alg"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	if req.ID == "" || req.PublicKey == "" {
		writeError(w, http.StatusBadRequest, "缺少凭证 ID 或公钥（请使用现代浏览器）")
		return
	}
	storedPub, err := s.webauthn.VerifyRegistration(req.ChallengeToken, req.ClientDataJSON, req.PublicKey, req.Alg)
	if err != nil {
		writeError(w, http.StatusBadRequest, "通行密钥校验失败: "+err.Error())
		return
	}
	name := strings.TrimSpace(req.Name)
	if name == "" {
		name = "通行密钥"
	}
	pk := webauthn.Passkey{
		ID:        req.ID,
		Name:      name,
		PublicKey: storedPub,
		Alg:       req.Alg,
		CreatedAt: time.Now().Format(time.RFC3339),
	}
	list := s.loadPasskeys(r)
	for _, existing := range list {
		if existing.ID == pk.ID {
			writeError(w, http.StatusConflict, "该通行密钥已注册")
			return
		}
	}
	list = append(list, pk)
	if err := s.savePasskeys(r, list); err != nil {
		handlePGError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{
		"id":         pk.ID,
		"name":       pk.Name,
		"created_at": pk.CreatedAt,
	})
}

func (s *Server) handleAdminDeletePasskey(w http.ResponseWriter, r *http.Request) {
	targetID := r.PathValue("id")
	list := s.loadPasskeys(r)
	next := make([]webauthn.Passkey, 0, len(list))
	for _, pk := range list {
		if pk.ID != targetID {
			next = append(next, pk)
		}
	}
	if err := s.savePasskeys(r, next); err != nil {
		handlePGError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"deleted": true})
}

func (s *Server) handlePasskeyLoginOptions(w http.ResponseWriter, r *http.Request) {
	list := s.loadPasskeys(r)
	if len(list) == 0 {
		writeJSON(w, http.StatusOK, map[string]any{"enabled": false})
		return
	}
	rpID := requestRPID(r)
	ch, tok, err := s.webauthn.IssueChallenge("auth", rpID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to issue challenge")
		return
	}
	allow := make([]map[string]string, 0, len(list))
	for _, pk := range list {
		allow = append(allow, map[string]string{
			"type": "public-key",
			"id":   pk.ID,
		})
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"enabled":         true,
		"challenge_token": tok,
		"publicKey": map[string]any{
			"challenge":        ch,
			"rpId":             rpID,
			"allowCredentials": allow,
			"userVerification": "preferred",
			"timeout":          60000,
		},
	})
}

func (s *Server) handlePasskeyLoginVerify(w http.ResponseWriter, r *http.Request) {
	var req struct {
		ChallengeToken    string `json:"challenge_token"`
		ID                string `json:"id"`
		ClientDataJSON    string `json:"clientDataJSON"`
		AuthenticatorData string `json:"authenticatorData"`
		Signature         string `json:"signature"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	list := s.loadPasskeys(r)
	idx := -1
	for i, pk := range list {
		if pk.ID == req.ID {
			idx = i
			break
		}
	}
	if idx < 0 {
		writeError(w, http.StatusUnauthorized, "未找到匹配的通行密钥")
		return
	}
	count, err := s.webauthn.VerifyAssertion(
		req.ChallengeToken,
		list[idx],
		req.ClientDataJSON,
		req.AuthenticatorData,
		req.Signature,
	)
	if err != nil {
		writeError(w, http.StatusUnauthorized, "通行密钥验证失败: "+err.Error())
		return
	}
	list[idx].SignCount = count
	list[idx].LastUsedAt = time.Now().Format(time.RFC3339)
	_ = s.savePasskeys(r, list)

	dbAuth := s.loadAdminAuth(r)
	userName := firstNonEmpty(dbAuth.Username, s.cfg.AdminUsername)
	token, err := auth.SignToken(s.cfg.JWTSecret, userName, 7*24*time.Hour)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to sign token")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"token":    token,
		"username": userName,
	})
}
