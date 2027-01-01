package main

import (
	"bytes"
	"context"
	"encoding/base32"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"testing"
	"time"

	"golang.org/x/crypto/bcrypt"
)

// The session duration an administrator chooses applies to sign-ins from then
// on, in the database and in the cookie; a session keeps its end, also when
// its token is replaced.
func TestSessionDuration(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	admin := os.Getenv("BONFIRE_ADMIN_PASSWORD")
	// signIn returns the session cookie and the session's minutes left.
	signIn := func() (*http.Cookie, int) {
		t.Helper()
		r := httptest.NewRequestWithContext(t.Context(), http.MethodPost, "/api/login", nil)
		r.RemoteAddr = "192.0.2.60:1000"
		r.SetBasicAuth("leitung", admin)
		w := httptest.NewRecorder()
		if _, err := a.login(t.Context(), w, r); err != nil {
			t.Fatal(err)
		}
		for _, c := range w.Result().Cookies() {
			if c.Name == "bonfire_session" {
				return c, left(t, f, c.Value)
			}
		}
		t.Fatal("The sign-in set no session cookie.")
		return nil, 0
	}
	refused := func(change sessionPolicyChange, code int) {
		t.Helper()
		before := f.snapshot()
		_, err := f.request(t.Context(), a.changeSessionPolicy, "/api/admin/session-policy", change)
		var p problem
		if !errors.As(err, &p) || p.code != code {
			t.Fatalf("%+v: expected %d, got %v", change.Minutes, code, err)
		}
		after := f.snapshot()
		for name, was := range before {
			if after[name] != was {
				t.Fatalf("A refused change altered %s", name)
			}
		}
	}
	listed := func() any {
		t.Helper()
		out, err := f.request(t.Context(), a.adminUsers, "/api/admin/users", nil)
		if err != nil {
			t.Fatal(err)
		}
		return out.(map[string]any)["sessionMinutes"]
	}

	// Until an administrator chooses, a sign-in lasts 30 minutes.
	first, minutes := signIn()
	if first.MaxAge != 1800 || minutes != 30 || listed() != 30 {
		t.Fatalf("default: cookie %d s, session %d min, listed %v", first.MaxAge, minutes, listed())
	}

	// The tests share one database: a test stopped before its reset below
	// must not leave the longer sign-in to the tests after it. Without a row
	// a sign-in lasts the default 30 minutes.
	t.Cleanup(func() {
		if _, err := f.owner.Exec(context.Background(), "DELETE FROM session_policy WHERE minutes<>30"); err != nil {
			t.Error(err)
		}
	})
	refused(sessionPolicyChange{Minutes: 45, CurrentPassword: admin}, 422)
	refused(sessionPolicyChange{Minutes: 240, CurrentPassword: "not the password"}, 403)

	// Other tests change the rules for signing in as well.
	last := f.value("SELECT max(id)::text FROM audit")
	saved := f.atomic(a.changeSessionPolicy, "/api/admin/session-policy", sessionPolicyChange{Minutes: 240, CurrentPassword: admin})
	if saved.(map[string]int)["sessionMinutes"] != 240 || listed() != 240 {
		t.Fatalf("Not saved: %v", saved)
	}
	if f.value("SELECT count(*)::text FROM audit WHERE action='Sitzungsdauer geändert' AND subject='30 → 240 min' AND username='leitung'") != "1" ||
		f.value("SELECT count(*)::text FROM audit WHERE entity_type='session_policy' AND id>$1::bigint", last) != "1" {
		t.Fatal("The change is not in the audit journal.")
	}
	// Choosing the duration in force changes and records nothing.
	f.atomic(a.changeSessionPolicy, "/api/admin/session-policy", sessionPolicyChange{Minutes: 240, CurrentPassword: admin})
	if f.value("SELECT count(*)::text FROM audit WHERE action='Sitzungsdauer geändert'") != "1" {
		t.Fatal("An unchanged duration was recorded.")
	}

	second, minutes := signIn()
	if second.MaxAge != 240*60 || minutes != 240 {
		t.Fatalf("after the change: cookie %d s, session %d min", second.MaxAge, minutes)
	}
	if minutes := left(t, f, first.Value); minutes != 30 {
		t.Fatalf("An open session moved its end to %d min.", minutes)
	}

	// A new password replaces the session's token; the new cookie lasts as
	// long as the session has left: neither the default 30 minutes nor a
	// fresh 240. The tests share one database, so this account of its own
	// changes its password, not leitung.
	owner, password := "session-owner-"+uuid(), "synthetic session passphrase"
	digest, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.MinCost)
	if err != nil {
		t.Fatal(err)
	}
	session := &http.Cookie{Name: "bonfire_session", Value: secret()}
	f.value("INSERT INTO users(name,password,role) VALUES($1,$2,'Write') RETURNING name", owner, string(digest))
	f.value("INSERT INTO sessions(token,username,expires) VALUES($1,$2,now()+interval '120 minutes') RETURNING username", hash(session.Value), owner)
	raw, err := json.Marshal(accountCommand{Action: "password", Password: password, NewPassword: "synthetic replacement passphrase"})
	if err != nil {
		t.Fatal(err)
	}
	r := httptest.NewRequestWithContext(t.Context(), http.MethodPost, "/api/account/security", bytes.NewReader(raw))
	r.AddCookie(session)
	w := httptest.NewRecorder()
	if _, err := a.changeAccountSecurity(t.Context(), w, r); err != nil {
		t.Fatal(err)
	}
	var rotated *http.Cookie
	for _, c := range w.Result().Cookies() {
		if c.Name == "bonfire_session" {
			rotated = c
		}
	}
	if rotated == nil || rotated.MaxAge < 119*60 || rotated.MaxAge > 120*60 || left(t, f, rotated.Value) != 120 {
		t.Fatalf("The replaced token does not keep the session's end: %+v", rotated)
	}

	// Back to the default, which the other tests of the shared database expect.
	f.atomic(a.changeSessionPolicy, "/api/admin/session-policy", sessionPolicyChange{Minutes: defaultSessionMinutes, CurrentPassword: admin})
	if _, minutes := signIn(); minutes != 30 || f.value("SELECT count(*)::text FROM audit WHERE action='Sitzungsdauer geändert' AND subject='240 → 30 min'") != "1" {
		t.Fatalf("The default is not back: %d min", minutes)
	}

	// An administrator with a second factor also confirms the change with a
	// code: without one, or with a wrong one, the duration stays.
	previous := f.value("SELECT coalesce(otp_secret,'') FROM users WHERE name='leitung'")
	seed := base32.StdEncoding.WithPadding(base32.NoPadding).EncodeToString([]byte("synthetic-policy-factor"))
	sealed, err := a.totp.seal("leitung", "active", seed)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		for _, step := range []struct {
			sql  string
			args []any
		}{
			{"UPDATE users SET otp_secret=NULLIF($1,''),otp_last=-1 WHERE name='leitung'", []any{previous}},
			{"DELETE FROM otp_failures WHERE identity=$1", []any{otpBudgetKey("leitung", sealed)}},
		} {
			if _, err := f.owner.Exec(context.Background(), step.sql, step.args...); err != nil {
				t.Error(err)
			}
		}
	})
	f.value("UPDATE users SET otp_secret=$1,otp_last=-1 WHERE name='leitung' RETURNING name", sealed)
	now := time.Now().Unix() / 30
	wrong := ""
	for candidate := 0; wrong == ""; candidate++ {
		wrong = fmt.Sprintf("%06d", candidate)
		for step := now - 2; step <= now+3; step++ {
			if syntheticTOTP(seed, step) == wrong {
				wrong = ""
			}
		}
	}
	for _, code := range []string{"", wrong} {
		_, err := f.request(t.Context(), a.changeSessionPolicy, "/api/admin/session-policy", sessionPolicyChange{Minutes: 60, CurrentPassword: admin, Code: code})
		var p problem
		if !errors.As(err, &p) || p.code != 403 || listed() != 30 {
			t.Fatalf("code %q: expected 403 and 30 minutes, got %v and %v", code, err, listed())
		}
	}
	// A plain request: the factor's attempt record is kept outside the
	// change's transaction, so the interruption check of atomic does not apply.
	saved, err = f.request(t.Context(), a.changeSessionPolicy, "/api/admin/session-policy", sessionPolicyChange{Minutes: 60, CurrentPassword: admin, Code: syntheticTOTP(seed, now)})
	if err != nil || saved.(map[string]int)["sessionMinutes"] != 60 || listed() != 60 {
		t.Fatalf("Not saved with a valid code: %v, %v", saved, err)
	}

	// Only an administrator chooses the duration.
	writer, cookie := "session-writer-"+uuid(), secret()
	f.value("INSERT INTO users(name,password,role) VALUES($1,'unused','Write') RETURNING name", writer)
	f.value("INSERT INTO sessions(token,username,expires) VALUES($1,$2,now()+interval '1 hour') RETURNING username", hash(cookie), writer)
	f.cookie = cookie
	refused(sessionPolicyChange{Minutes: 720, CurrentPassword: "unused"}, 403)
}

// left is the minutes, rounded, until the session of the token ends.
func left(t *testing.T, f *transactionFixture, token string) int {
	t.Helper()
	n, err := strconv.Atoi(f.value("SELECT round(extract(epoch FROM expires-now())/60)::int::text FROM sessions WHERE token=$1", hash(token)))
	if err != nil {
		t.Fatal(err)
	}
	return n
}
