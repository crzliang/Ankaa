package cap_test

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"strconv"
	"strings"
	"testing"

	"ankaa-functions/internal/cap"
)

func TestCapChallengeRedeemValidate(t *testing.T) {
	svc := cap.New("unit-test-secret")
	ch, err := svc.CreateChallenge()
	if err != nil {
		t.Fatalf("create challenge: %v", err)
	}
	if ch.Challenge.C != cap.DefaultCount {
		t.Fatalf("expected %d challenges, got %d", cap.DefaultCount, ch.Challenge.C)
	}

	// Solve all sub-challenges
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

	redeemed := svc.Redeem(ch.Token, solutions)
	if !redeemed.Success || redeemed.Token == "" {
		t.Fatalf("expected redeem success, got %+v", redeemed)
	}

	// Replaying the same challenge must fail
	if replay := svc.Redeem(ch.Token, solutions); replay.Success {
		t.Fatal("expected challenge replay to fail")
	}

	// First token validation succeeds, second replay fails
	if !svc.ValidateToken(redeemed.Token) {
		t.Fatal("expected cap token validation to succeed")
	}
	if svc.ValidateToken(redeemed.Token) {
		t.Fatal("expected cap token replay to fail")
	}
}
