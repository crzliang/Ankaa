package webauthn_test

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"testing"

	"ankaa-functions/internal/webauthn"
)

func TestWebAuthnRegisterAndAuthenticateES256(t *testing.T) {
	svc := webauthn.New("test-secret")
	rpID := "localhost"

	// 1. Issue registration challenge
	ch, regTok, err := svc.IssueChallenge("reg", rpID)
	if err != nil {
		t.Fatalf("issue reg challenge: %v", err)
	}

	// Generate P-256 keypair simulating authenticator
	priv, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatalf("gen key: %v", err)
	}
	spki, err := x509.MarshalPKIXPublicKey(&priv.PublicKey)
	if err != nil {
		t.Fatalf("marshal spki: %v", err)
	}
	spkiB64 := base64.RawURLEncoding.EncodeToString(spki)

	regClientData, _ := json.Marshal(map[string]string{
		"type":      "webauthn.create",
		"challenge": ch,
		"origin":    "http://localhost:5173",
	})
	regClientB64 := base64.RawURLEncoding.EncodeToString(regClientData)

	storedPub, err := svc.VerifyRegistration(regTok, regClientB64, spkiB64, -7)
	if err != nil {
		t.Fatalf("verify registration: %v", err)
	}

	cred := webauthn.Passkey{
		ID:        "cred-1",
		Name:      "MacBook Touch ID",
		PublicKey: storedPub,
		Alg:       -7,
	}

	// 2. Authenticate
	authCh, authTok, err := svc.IssueChallenge("auth", rpID)
	if err != nil {
		t.Fatalf("issue auth challenge: %v", err)
	}
	authClientData, _ := json.Marshal(map[string]string{
		"type":      "webauthn.get",
		"challenge": authCh,
		"origin":    "http://localhost:5173",
	})
	authClientB64 := base64.RawURLEncoding.EncodeToString(authClientData)

	rpHash := sha256.Sum256([]byte(rpID))
	authData := make([]byte, 37)
	copy(authData[:32], rpHash[:])
	authData[32] = 0x05 // UP + UV
	binary.BigEndian.PutUint32(authData[33:37], 7)

	cdHash := sha256.Sum256(authClientData)
	signed := append(append([]byte{}, authData...), cdHash[:]...)
	digest := sha256.Sum256(signed)
	sig, err := ecdsa.SignASN1(rand.Reader, priv, digest[:])
	if err != nil {
		t.Fatalf("sign assertion: %v", err)
	}

	count, err := svc.VerifyAssertion(
		authTok,
		cred,
		authClientB64,
		base64.RawURLEncoding.EncodeToString(authData),
		base64.RawURLEncoding.EncodeToString(sig),
	)
	if err != nil {
		t.Fatalf("verify assertion: %v", err)
	}
	if count != 7 {
		t.Fatalf("expected signCount 7, got %d", count)
	}
}
