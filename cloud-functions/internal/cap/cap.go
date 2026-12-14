package cap

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	DefaultCount      = 32
	DefaultSaltSize   = 32
	DefaultDifficulty = 4
	ChallengeTTL      = 5 * time.Minute
	VerifiedTokenTTL  = 5 * time.Minute
)

type ChallengeConfig struct {
	C int `json:"c"`
	S int `json:"s"`
	D int `json:"d"`
}

type ChallengeResponse struct {
	Challenge ChallengeConfig `json:"challenge"`
	Token     string          `json:"token"`
	Expires   int64           `json:"expires"`
}

type RedeemResponse struct {
	Success bool   `json:"success"`
	Token   string `json:"token,omitempty"`
	Expires int64  `json:"expires,omitempty"`
	Error   string `json:"error,omitempty"`
	Reason  string `json:"reason,omitempty"`
}

type tokenPayload struct {
	Kind string `json:"k"` // "ch" or "ok"
	ID   string `json:"i"`
	C    int    `json:"c,omitempty"`
	S    int    `json:"s,omitempty"`
	D    int    `json:"d,omitempty"`
	Exp  int64  `json:"e"` // unix ms
}

type Service struct {
	secret string
	mu     sync.Mutex
	used   map[string]int64 // id -> exp ms
}

func New(secret string) *Service {
	return &Service{
		secret: secret,
		used:   make(map[string]int64),
	}
}

func (s *Service) CreateChallenge() (ChallengeResponse, error) {
	return s.CreateChallengeWithConfig(DefaultCount, DefaultSaltSize, DefaultDifficulty)
}

func (s *Service) CreateChallengeWithConfig(count, saltSize, difficulty int) (ChallengeResponse, error) {
	if count < 1 {
		count = DefaultCount
	} else if count > 200 {
		count = 200
	}
	if saltSize < 16 {
		saltSize = DefaultSaltSize
	} else if saltSize > 64 {
		saltSize = 64
	}
	if difficulty < 1 {
		difficulty = DefaultDifficulty
	} else if difficulty > 6 {
		difficulty = 6
	}

	idBytes := make([]byte, 16)
	if _, err := rand.Read(idBytes); err != nil {
		return ChallengeResponse{}, err
	}
	exp := time.Now().Add(ChallengeTTL).UnixMilli()
	payload := tokenPayload{
		Kind: "ch",
		ID:   hex.EncodeToString(idBytes),
		C:    count,
		S:    saltSize,
		D:    difficulty,
		Exp:  exp,
	}
	tok, err := s.sign(payload)
	if err != nil {
		return ChallengeResponse{}, err
	}
	return ChallengeResponse{
		Challenge: ChallengeConfig{
			C: payload.C,
			S: payload.S,
			D: payload.D,
		},
		Token:   tok,
		Expires: exp,
	}, nil
}

func (s *Service) Redeem(challengeToken string, solutions []int64) RedeemResponse {
	p, err := s.verify(challengeToken, "ch")
	if err != nil {
		reason := "invalid"
		if errors.Is(err, errExpired) {
			reason = "expired"
		}
		return RedeemResponse{Success: false, Error: err.Error(), Reason: reason}
	}

	if len(solutions) != p.C {
		return RedeemResponse{Success: false, Error: "invalid solution count"}
	}

	for i := 1; i <= p.C; i++ {
		salt := PRNG(fmt.Sprintf("%s%d", challengeToken, i), p.S)
		target := PRNG(fmt.Sprintf("%s%dd", challengeToken, i), p.D)
		sum := sha256.Sum256([]byte(salt + strconv.FormatInt(solutions[i-1], 10)))
		hexHash := hex.EncodeToString(sum[:])
		if !strings.HasPrefix(hexHash, target) {
			return RedeemResponse{Success: false, Error: "invalid solution"}
		}
	}

	if !s.consume(p.ID, p.Exp) {
		return RedeemResponse{Success: false, Error: "challenge already used"}
	}

	idBytes := make([]byte, 16)
	_, _ = rand.Read(idBytes)
	exp := time.Now().Add(VerifiedTokenTTL).UnixMilli()
	okTok, err := s.sign(tokenPayload{
		Kind: "ok",
		ID:   hex.EncodeToString(idBytes),
		Exp:  exp,
	})
	if err != nil {
		return RedeemResponse{Success: false, Error: "failed to issue token"}
	}
	return RedeemResponse{
		Success: true,
		Token:   okTok,
		Expires: exp,
	}
}

func (s *Service) ValidateToken(token string) bool {
	p, err := s.verify(token, "ok")
	if err != nil {
		return false
	}
	return s.consume(p.ID, p.Exp)
}

// PRNG matches @cap.js/widget's exact FNV-1a + xorshift32 deterministic hex generator.
func PRNG(seed string, length int) string {
	var state uint32 = 2166136261
	for i := 0; i < len(seed); i++ {
		state ^= uint32(seed[i])
		state += (state << 1) + (state << 4) + (state << 7) + (state << 8) + (state << 24)
	}
	var b strings.Builder
	b.Grow(length + 8)
	for b.Len() < length {
		state ^= state << 13
		state ^= state >> 17
		state ^= state << 5
		b.WriteString(fmt.Sprintf("%08x", state))
	}
	return b.String()[:length]
}

var errExpired = errors.New("challenge expired")

func (s *Service) sign(p tokenPayload) (string, error) {
	raw, err := json.Marshal(p)
	if err != nil {
		return "", err
	}
	body := base64.RawURLEncoding.EncodeToString(raw)
	mac := hmac.New(sha256.New, []byte("cap:"+s.secret))
	mac.Write([]byte(body))
	sig := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	return body + "." + sig, nil
}

func (s *Service) verify(tok, expectedKind string) (*tokenPayload, error) {
	body, sig, ok := strings.Cut(strings.TrimSpace(tok), ".")
	if !ok || body == "" || sig == "" {
		return nil, errors.New("malformed token")
	}
	mac := hmac.New(sha256.New, []byte("cap:"+s.secret))
	mac.Write([]byte(body))
	expectedSig := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	if subtle.ConstantTimeCompare([]byte(sig), []byte(expectedSig)) != 1 {
		return nil, errors.New("invalid signature")
	}
	raw, err := base64.RawURLEncoding.DecodeString(body)
	if err != nil {
		return nil, errors.New("invalid payload")
	}
	var p tokenPayload
	if err := json.Unmarshal(raw, &p); err != nil {
		return nil, errors.New("corrupt payload")
	}
	if p.Kind != expectedKind {
		return nil, errors.New("wrong token kind")
	}
	if time.Now().UnixMilli() > p.Exp {
		return nil, errExpired
	}
	return &p, nil
}

func (s *Service) consume(id string, exp int64) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := time.Now().UnixMilli()
	if len(s.used) > 512 {
		for k, v := range s.used {
			if v < now {
				delete(s.used, k)
			}
		}
	}
	if _, exists := s.used[id]; exists {
		return false
	}
	s.used[id] = exp
	return true
}
