package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"testing"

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

	saved := f.atomic(a.changeSessionPolicy, "/api/admin/session-policy", sessionPolicyChange{Minutes: 240, CurrentPassword: admin})
	if saved.(map[string]int)["sessionMinutes"] != 240 || listed() != 240 {
		t.Fatalf("Not saved: %v", saved)
	}
	if f.value("SELECT count(*)::text FROM audit WHERE action='Sitzungsdauer geändert' AND subject='30 → 240 min' AND username='leitung'") != "1" ||
		f.value("SELECT count(*)::text FROM audit WHERE entity_type='session_policy'") != "1" {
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
