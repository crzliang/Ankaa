package auth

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
	"strings"
	"time"
)

type Claims struct {
	Sub string `json:"sub"`
	Exp int64  `json:"exp"`
	Iat int64  `json:"iat"`
}

func b64url(data []byte) string {
	return base64.RawURLEncoding.EncodeToString(data)
}

func signHS256(secret, message string) string {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(message))
	return b64url(mac.Sum(nil))
}

func SignToken(secret, username string, ttl time.Duration) (string, error) {
	header, err := json.Marshal(map[string]string{"alg": "HS256", "typ": "JWT"})
	if err != nil {
		return "", err
	}
	now := time.Now().Unix()
	payload, err := json.Marshal(Claims{
		Sub: username,
		Iat: now,
		Exp: now + int64(ttl.Seconds()),
	})
	if err != nil {
		return "", err
	}
	unsigned := b64url(header) + "." + b64url(payload)
	sig := signHS256(secret, unsigned)
	return unsigned + "." + sig, nil
}

func VerifyToken(secret, token string) (*Claims, error) {
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		return nil, errors.New("invalid token format")
	}
	unsigned := parts[0] + "." + parts[1]
	expected := signHS256(secret, unsigned)
	if subtle.ConstantTimeCompare([]byte(parts[2]), []byte(expected)) != 1 {
		return nil, errors.New("invalid token signature")
	}
	rawPayload, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return nil, errors.New("invalid token payload")
	}
	var claims Claims
	if err := json.Unmarshal(rawPayload, &claims); err != nil {
		return nil, errors.New("malformed claims")
	}
	if time.Now().Unix() > claims.Exp {
		return nil, errors.New("token expired")
	}
	return &claims, nil
}

// HashPassword produces a salted iterated SHA-256 hash ("s256$<saltHex>$<hashHex>").
func HashPassword(plain string) (string, error) {
	salt := make([]byte, 16)
	if _, err := rand.Read(salt); err != nil {
		return "", err
	}
	saltHex := hex.EncodeToString(salt)
	digest := derivePasswordHash(plain, saltHex)
	return fmt.Sprintf("s256$%s$%s", saltHex, digest), nil
}

func derivePasswordHash(plain, saltHex string) string {
	data := []byte(saltHex + ":" + plain)
	var sum [32]byte
	for i := 0; i < 10000; i++ {
		sum = sha256.Sum256(data)
		data = sum[:]
	}
	return hex.EncodeToString(sum[:])
}

func VerifyPassword(plain, stored string) bool {
	if stored == "" {
		return false
	}
	parts := strings.Split(stored, "$")
	if len(parts) == 3 && parts[0] == "s256" {
		computed := derivePasswordHash(plain, parts[1])
		return subtle.ConstantTimeCompare([]byte(computed), []byte(parts[2])) == 1
	}
	// Fallback constant-time comparison for legacy plaintext entries
	return subtle.ConstantTimeCompare([]byte(plain), []byte(stored)) == 1
}

func HashVisitor(ip, ua string) string {
	sum := sha256.Sum256([]byte("ankaa-visitor:" + ip + "|" + ua))
	return hex.EncodeToString(sum[:16])
}
