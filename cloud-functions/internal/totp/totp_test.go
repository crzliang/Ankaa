package totp_test

import (
	"testing"
	"time"

	"ankaa-functions/internal/totp"
)

func TestTOTPGenerateAndVerify(t *testing.T) {
	secret, err := totp.GenerateSecret()
	if err != nil {
		t.Fatalf("generate secret: %v", err)
	}
	now := time.Now()
	code, err := totp.GenerateCode(secret, now)
	if err != nil {
		t.Fatalf("generate code: %v", err)
	}
	if len(code) != 6 {
		t.Fatalf("expected 6-digit code, got %q", code)
	}
	if !totp.Verify(secret, code, now) {
		t.Fatal("expected current TOTP code to verify")
	}
	if !totp.Verify(secret, code, now.Add(25*time.Second)) {
		t.Fatal("expected code within ±1 window to verify")
	}
	if totp.Verify(secret, "000000", now) && code != "000000" {
		t.Fatal("expected wrong code to fail")
	}
}
