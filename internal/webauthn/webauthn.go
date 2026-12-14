package webauthn

import (
	"crypto"
	"crypto/ecdsa"
	"crypto/hmac"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/subtle"
	"crypto/x509"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"net/url"
	"strings"
	"sync"
	"time"
)

type Passkey struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	PublicKey  string `json:"public_key"` // base64url SPKI DER
	Alg        int    `json:"alg"`        // -7 (ES256) or -257 (RS256)
	SignCount  uint32 `json:"sign_count"`
	CreatedAt  string `json:"created_at"`
	LastUsedAt string `json:"last_used_at,omitempty"`
}

type challengePayload struct {
	Kind      string `json:"k"` // "reg" or "auth"
	Challenge string `json:"c"` // base64url
	RPID      string `json:"r"`
	Exp       int64  `json:"e"` // unix ms
}

type Service struct {
	secret string
	mu     sync.Mutex
	used   map[string]int64
}

func New(secret string) *Service {
	return &Service{
		secret: secret,
		used:   make(map[string]int64),
	}
}

func (s *Service) IssueChallenge(kind, rpID string) (challengeB64, signedToken string, err error) {
	raw := make([]byte, 32)
	if _, err := rand.Read(raw); err != nil {
		return "", "", err
	}
	ch := base64.RawURLEncoding.EncodeToString(raw)
	tok, err := s.sign(challengePayload{
		Kind:      kind,
		Challenge: ch,
		RPID:      rpID,
		Exp:       time.Now().Add(5 * time.Minute).UnixMilli(),
	})
	if err != nil {
		return "", "", err
	}
	return ch, tok, nil
}

type clientData struct {
	Type      string `json:"type"`
	Challenge string `json:"challenge"`
	Origin    string `json:"origin"`
}

func (s *Service) VerifyRegistration(signedToken, clientDataB64, spkiB64 string, alg int) (string, error) {
	p, err := s.verifyAndConsume(signedToken, "reg")
	if err != nil {
		return "", err
	}
	if err := verifyClientData(clientDataB64, "webauthn.create", p.Challenge, p.RPID); err != nil {
		return "", err
	}
	spkiBytes, err := decodeB64Flexible(spkiB64)
	if err != nil {
		return "", errors.New("invalid public key encoding")
	}
	pub, err := x509.ParsePKIXPublicKey(spkiBytes)
	if err != nil {
		return "", errors.New("unsupported or invalid SPKI public key")
	}
	switch pub.(type) {
	case *ecdsa.PublicKey, *rsa.PublicKey:
	default:
		return "", errors.New("unsupported public key algorithm (only ES256 and RS256 supported)")
	}
	_ = alg
	return base64.RawURLEncoding.EncodeToString(spkiBytes), nil
}

func (s *Service) VerifyAssertion(signedToken string, cred Passkey, clientDataB64, authDataB64, sigB64 string) (uint32, error) {
	p, err := s.verifyAndConsume(signedToken, "auth")
	if err != nil {
		return 0, err
	}
	clientDataBytes, err := decodeB64Flexible(clientDataB64)
	if err != nil {
		return 0, errors.New("invalid clientDataJSON")
	}
	if err := verifyClientDataBytes(clientDataBytes, "webauthn.get", p.Challenge, p.RPID); err != nil {
		return 0, err
	}

	authDataBytes, err := decodeB64Flexible(authDataB64)
	if err != nil || len(authDataBytes) < 37 {
		return 0, errors.New("invalid authenticatorData")
	}
	expectedRPIDHash := sha256.Sum256([]byte(p.RPID))
	if subtle.ConstantTimeCompare(authDataBytes[:32], expectedRPIDHash[:]) != 1 {
		return 0, errors.New("rpIdHash mismatch")
	}
	// Bit 0 = User Present (UP)
	if authDataBytes[32]&0x01 == 0 {
		return 0, errors.New("user presence flag not set")
	}
	signCount := binary.BigEndian.Uint32(authDataBytes[33:37])

	sigBytes, err := decodeB64Flexible(sigB64)
	if err != nil {
		return 0, errors.New("invalid signature encoding")
	}
	spkiBytes, err := decodeB64Flexible(cred.PublicKey)
	if err != nil {
		return 0, errors.New("stored public key corrupt")
	}
	pub, err := x509.ParsePKIXPublicKey(spkiBytes)
	if err != nil {
		return 0, errors.New("failed to parse stored public key")
	}

	clientDataHash := sha256.Sum256(clientDataBytes)
	signedPayload := make([]byte, 0, len(authDataBytes)+len(clientDataHash))
	signedPayload = append(signedPayload, authDataBytes...)
	signedPayload = append(signedPayload, clientDataHash[:]...)
	digest := sha256.Sum256(signedPayload)

	switch k := pub.(type) {
	case *ecdsa.PublicKey:
		if !ecdsa.VerifyASN1(k, digest[:], sigBytes) {
			return 0, errors.New("invalid ECDSA signature")
		}
	case *rsa.PublicKey:
		if err := rsa.VerifyPKCS1v15(k, crypto.SHA256, digest[:], sigBytes); err != nil {
			return 0, errors.New("invalid RSA signature")
		}
	default:
		return 0, errors.New("unsupported key type")
	}

	return signCount, nil
}

func verifyClientData(b64, expectedType, expectedChallenge, expectedRPID string) error {
	raw, err := decodeB64Flexible(b64)
	if err != nil {
		return errors.New("invalid clientDataJSON encoding")
	}
	return verifyClientDataBytes(raw, expectedType, expectedChallenge, expectedRPID)
}

func verifyClientDataBytes(raw []byte, expectedType, expectedChallenge, expectedRPID string) error {
	var cd clientData
	if err := json.Unmarshal(raw, &cd); err != nil {
		return errors.New("malformed clientDataJSON")
	}
	if cd.Type != expectedType {
		return errors.New("unexpected clientData type")
	}
	if subtle.ConstantTimeCompare([]byte(cd.Challenge), []byte(expectedChallenge)) != 1 {
		return errors.New("challenge mismatch")
	}
	u, err := url.Parse(cd.Origin)
	if err != nil || u.Hostname() == "" {
		return errors.New("invalid origin")
	}
	host := strings.ToLower(u.Hostname())
	rp := strings.ToLower(expectedRPID)
	if host != rp && !strings.HasSuffix(host, "."+rp) {
		return errors.New("origin does not match rpId")
	}
	return nil
}

func decodeB64Flexible(s string) ([]byte, error) {
	s = strings.TrimSpace(s)
	if b, err := base64.RawURLEncoding.DecodeString(s); err == nil {
		return b, nil
	}
	if b, err := base64.URLEncoding.DecodeString(s); err == nil {
		return b, nil
	}
	return base64.StdEncoding.DecodeString(s)
}

func (s *Service) sign(p challengePayload) (string, error) {
	raw, err := json.Marshal(p)
	if err != nil {
		return "", err
	}
	body := base64.RawURLEncoding.EncodeToString(raw)
	mac := hmac.New(sha256.New, []byte("webauthn:"+s.secret))
	mac.Write([]byte(body))
	sig := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	return body + "." + sig, nil
}

func (s *Service) verifyAndConsume(tok, expectedKind string) (*challengePayload, error) {
	body, sig, ok := strings.Cut(strings.TrimSpace(tok), ".")
	if !ok {
		return nil, errors.New("malformed challenge token")
	}
	mac := hmac.New(sha256.New, []byte("webauthn:"+s.secret))
	mac.Write([]byte(body))
	expectedSig := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	if subtle.ConstantTimeCompare([]byte(sig), []byte(expectedSig)) != 1 {
		return nil, errors.New("invalid challenge signature")
	}
	raw, err := base64.RawURLEncoding.DecodeString(body)
	if err != nil {
		return nil, errors.New("invalid challenge payload")
	}
	var p challengePayload
	if err := json.Unmarshal(raw, &p); err != nil {
		return nil, errors.New("corrupt challenge payload")
	}
	if p.Kind != expectedKind {
		return nil, errors.New("wrong challenge kind")
	}
	now := time.Now().UnixMilli()
	if now > p.Exp {
		return nil, errors.New("challenge expired")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, exists := s.used[p.Challenge]; exists {
		return nil, errors.New("challenge already used")
	}
	s.used[p.Challenge] = p.Exp
	return &p, nil
}
