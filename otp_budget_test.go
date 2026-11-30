package main

import (
	"crypto/hmac"
	"crypto/sha1"
	"encoding/base32"
	"encoding/binary"
	"errors"
	"fmt"
	"testing"
	"time"
)

func syntheticTOTP(seed string, step int64) string {
	key, _ := base32.StdEncoding.WithPadding(base32.NoPadding).DecodeString(seed)
	var msg [8]byte
	binary.BigEndian.PutUint64(msg[:], uint64(step))
	h := hmac.New(sha1.New, key)
	h.Write(msg[:])
	b := h.Sum(nil)
	off := b[len(b)-1] & 15
	return fmt.Sprintf("%06d", (binary.BigEndian.Uint32(b[off:off+4])&0x7fffffff)%1000000)
}

// Failures across separate challenges and transactions share one budget, and
// a lock refuses even the correct code until it expires.
func TestSecondFactorFailuresLockAcrossAttempts(t *testing.T) {
	f := newTxFixture(t)
	a, ctx := f.app, t.Context()
	seed := base32.StdEncoding.WithPadding(base32.NoPadding).EncodeToString([]byte("synthetic-otp-seed-20"))
	sealed, err := a.totp.seal("leitung", "active", seed)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now().Unix() / 30
	valid := map[string]bool{}
	for step := now - 1; step <= now+2; step++ {
		valid[syntheticTOTP(seed, step)] = true
	}
	wrong := "000000"
	for valid[wrong] {
		wrong = fmt.Sprintf("%06d", (len(wrong)*7919+int(now))%1000000)
	}
	status := func(code string) int {
		err := a.verifyCode(ctx, a.db, "leitung", sealed, code)
		var p problem
		if errors.As(err, &p) {
			return p.code
		}
		if err != nil {
			t.Fatal(err)
		}
		return 200
	}
	for i := 1; i <= 10; i++ {
		if got := status(wrong); got != 401 {
			t.Fatalf("failure %d returned %d", i, got)
		}
	}
	if got := status(syntheticTOTP(seed, time.Now().Unix()/30)); got != 429 {
		t.Fatalf("correct code during the lock returned %d, want 429", got)
	}
	if f.value("SELECT count(*)::text FROM audit WHERE username='leitung' AND action='Zweiter Faktor vorübergehend gesperrt'") != "1" {
		t.Fatal("the lock left no audit receipt")
	}
	if f.value("SELECT count(*)::text FROM otp_failures WHERE identity=sha256('otp|leitung'::bytea)") != "1" {
		t.Fatal("failures were not recorded for the account")
	}
	if f.value("SELECT (locked_until<=clock_timestamp()+interval '1 hour')::text FROM otp_failures WHERE identity=sha256('otp|leitung'::bytea)") != "true" {
		t.Fatal("the lock exceeds one hour")
	}
	f.value("UPDATE otp_failures SET locked_until=clock_timestamp()-interval '1 second' WHERE identity=sha256('otp|leitung'::bytea) RETURNING 'x'")
	if got := status(syntheticTOTP(seed, time.Now().Unix()/30)); got != 200 {
		t.Fatalf("correct code after the lock returned %d", got)
	}
	if f.value("SELECT count(*)::text FROM otp_failures WHERE identity=sha256('otp|leitung'::bytea)") != "0" {
		t.Fatal("a successful code did not clear the failure budget")
	}
	// The shared test database keeps running later tests as leitung.
	f.value("UPDATE users SET otp_last=-1 WHERE name='leitung' RETURNING name")
}
