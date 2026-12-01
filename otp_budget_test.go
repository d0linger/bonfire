package main

import (
	"context"
	"crypto/hmac"
	"crypto/sha1"
	"encoding/base32"
	"encoding/binary"
	"errors"
	"fmt"
	"sync"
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
	// The shared test database keeps running later tests as leitung, also
	// after a failed assertion.
	seed := base32.StdEncoding.WithPadding(base32.NoPadding).EncodeToString([]byte("synthetic-otp-seed-20"))
	sealed, err := a.totp.seal("leitung", "active", seed)
	if err != nil {
		t.Fatal(err)
	}
	key := otpBudgetKey("leitung", sealed)
	// t.Context is already cancelled when cleanups run.
	t.Cleanup(func() {
		ctx := context.Background()
		if _, err := f.owner.Exec(ctx, "UPDATE users SET otp_last=-1 WHERE name='leitung'"); err != nil {
			t.Error(err)
		}
		if _, err := f.owner.Exec(ctx, "DELETE FROM otp_failures WHERE identity=$1", key); err != nil {
			t.Error(err)
		}
	})
	now := time.Now().Unix() / 30
	valid := map[string]bool{}
	for step := now - 1; step <= now+2; step++ {
		valid[syntheticTOTP(seed, step)] = true
	}
	wrong := "000000"
	for candidate := 0; valid[wrong]; candidate++ {
		wrong = fmt.Sprintf("%06d", candidate)
	}
	status := func(code string) int {
		tx, err := a.db.Begin(ctx)
		if err != nil {
			t.Error(err)
			return 0
		}
		defer tx.Rollback(ctx)
		if err = a.verifyCode(ctx, tx, "leitung", sealed, code); err == nil {
			err = tx.Commit(ctx)
		}
		var p problem
		if errors.As(err, &p) {
			return p.code
		}
		if err != nil {
			t.Error(err)
			return 0
		}
		return 200
	}
	var receiptsBefore int
	if err := f.owner.QueryRow(ctx, "SELECT count(*) FROM audit WHERE username='leitung' AND action='Zweiter Faktor vorübergehend gesperrt'").Scan(&receiptsBefore); err != nil {
		t.Fatal(err)
	}
	// Parallel wrong codes: exactly the ten budgeted failures are evaluated,
	// every other attempt is refused by the lock.
	results := make(chan int, 30)
	var wg sync.WaitGroup
	for range 30 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			results <- status(wrong)
		}()
	}
	wg.Wait()
	close(results)
	counts := map[int]int{}
	for code := range results {
		counts[code]++
	}
	if counts[401] != 10 || counts[429] != 20 {
		t.Fatalf("parallel wrong codes: %v, want 10 evaluated and 20 refused", counts)
	}
	if f.value("SELECT (locked_until-updated_at BETWEEN interval '59 seconds' AND interval '61 seconds')::text FROM otp_failures WHERE identity=$1", key) != "true" {
		t.Fatal("the first lock does not last one minute")
	}
	if got := status(syntheticTOTP(seed, time.Now().Unix()/30)); got != 429 {
		t.Fatalf("correct code during the lock returned %d, want 429", got)
	}
	if f.value("SELECT count(*)::text FROM audit WHERE username='leitung' AND action='Zweiter Faktor vorübergehend gesperrt'") != fmt.Sprint(receiptsBefore+1) {
		t.Fatal("the lock left no audit receipt")
	}
	if f.value("SELECT count(*)::text FROM otp_failures WHERE identity=$1", key) != "1" {
		t.Fatal("failures were not recorded for the account")
	}
	if f.value("SELECT (locked_until<=clock_timestamp()+interval '1 hour')::text FROM otp_failures WHERE identity=$1", key) != "true" {
		t.Fatal("the lock exceeds one hour")
	}
	f.value("UPDATE otp_failures SET locked_until=clock_timestamp()-interval '1 second' WHERE identity=$1 RETURNING 'x'", key)
	if got := status(syntheticTOTP(seed, time.Now().Unix()/30)); got != 200 {
		t.Fatalf("correct code after the lock returned %d", got)
	}
	if f.value("SELECT count(*)::text FROM otp_failures WHERE identity=$1", key) != "0" {
		t.Fatal("a successful code did not clear the failure budget")
	}
	// A very long failure history still records the next failure and keeps
	// the lock at one hour instead of overflowing the interval.
	f.value("INSERT INTO otp_failures(identity,failures,updated_at) VALUES ($1,500,clock_timestamp()) RETURNING 'x'", key)
	var until time.Time
	if err := a.loginLimits.QueryRow(ctx, "SELECT record_otp_failure($1,'leitung')", key).Scan(&until); err != nil {
		t.Fatalf("failure 501 was not recorded: %v", err)
	}
	// Both timestamps come from the database clock; the lock is set an
	// instant after the failure is counted.
	if f.value("SELECT (locked_until-updated_at BETWEEN interval '1 hour' AND interval '1 hour 1 second')::text FROM otp_failures WHERE identity=$1", key) != "true" {
		t.Fatalf("lock after 501 failures (until %s) does not last one hour", until)
	}
	// The count starts over only after a full day without failures.
	record := func() bool {
		var locked *time.Time
		if err := a.loginLimits.QueryRow(ctx, "SELECT record_otp_failure($1,'leitung')", key).Scan(&locked); err != nil {
			t.Fatal(err)
		}
		return locked != nil
	}
	f.value("UPDATE otp_failures SET failures=12,locked_until=NULL,updated_at=clock_timestamp()-interval '23 hours' WHERE identity=$1 RETURNING 'x'", key)
	if !record() {
		t.Fatal("a failure within a day of the last one did not keep the count")
	}
	f.value("UPDATE otp_failures SET failures=12,locked_until=NULL,updated_at=clock_timestamp()-interval '25 hours' WHERE identity=$1 RETURNING 'x'", key)
	if record() || f.value("SELECT failures::text FROM otp_failures WHERE identity=$1", key) != "1" {
		t.Fatal("a day without failures did not start the count over")
	}
}
