package main

import (
	"bytes"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestLoginSourceHonoursOnlyTrustedProxies(t *testing.T) {
	request := func(peer string, forwarded ...string) *http.Request {
		r := httptest.NewRequest(http.MethodPost, "/api/login", nil)
		r.RemoteAddr = peer
		for _, v := range forwarded {
			r.Header.Add("X-Forwarded-For", v)
		}
		return r
	}
	saved := trustedProxies
	t.Cleanup(func() { trustedProxies = saved })
	trustedProxies = nil
	if got := loginSource(request("172.18.0.1:5000", "198.51.100.7")); got != "172.18.0.1" {
		t.Fatalf("untrusted deployment used the forwarded header: %s", got)
	}
	var err error
	if trustedProxies, err = parseTrustedProxies(" 172.18.0.1, 10.0.0.0/8 "); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		peer      string
		forwarded []string
		want      string
	}{
		{"172.18.0.1:5000", []string{"203.0.113.9, 198.51.100.7"}, "198.51.100.7"},
		{"172.18.0.1:5000", []string{"198.51.100.7", "10.1.2.3"}, "198.51.100.7"},
		{"172.18.0.1:5000", []string{"not-an-address"}, "172.18.0.1"},
		{"172.18.0.1:5000", nil, "172.18.0.1"},
		{"192.0.2.44:5000", []string{"198.51.100.7"}, "192.0.2.44"},
		{"[::ffff:172.18.0.1]:5000", []string{"198.51.100.7"}, "198.51.100.7"},
		// One IPv6 client holds a whole /64 and is counted as one source.
		{"172.18.0.1:5000", []string{"2001:db8:1:2::1"}, "2001:db8:1:2::/64"},
		{"172.18.0.1:5000", []string{"2001:db8:1:2:ffff::9"}, "2001:db8:1:2::/64"},
		{"172.18.0.1:5000", []string{"2001:db8:1:3::1"}, "2001:db8:1:3::/64"},
		{"[2001:db8:1:2::1]:5000", nil, "2001:db8:1:2::/64"},
		{"[fe80::1%eth0]:5000", nil, "fe80::/64"},
		// IPv4 written as IPv6 stays the one address it is.
		{"[::ffff:192.0.2.44]:5000", nil, "192.0.2.44"},
		{"172.18.0.1:5000", []string{"::ffff:198.51.100.7"}, "198.51.100.7"},
	} {
		if got := loginSource(request(tc.peer, tc.forwarded...)); got != tc.want {
			t.Errorf("peer %s with %q: got %s, want %s", tc.peer, tc.forwarded, got, tc.want)
		}
	}
	if _, err := parseTrustedProxies("172.18.0.1,proxy.example"); err == nil {
		t.Fatal("an invalid proxy entry was accepted")
	}
	if _, err := parseTrustedProxies("::ffff:0.0.0.0/80"); err == nil {
		t.Fatal("a mapped prefix shorter than /96 was accepted")
	}
	if trustedProxies, err = parseTrustedProxies("::ffff:172.18.0.0/112"); err != nil {
		t.Fatal(err)
	}
	if got := loginSource(request("172.18.0.1:5000", "198.51.100.7")); got != "198.51.100.7" {
		t.Fatalf("a mapped proxy prefix did not match its IPv4 peer: %s", got)
	}
	trustedProxies = nil
	a, b := request("[2001:db8:1:2::1]:443"), request("[2001:db8:1:2:ffff::9]:443")
	if !bytes.Equal(passkeySource(a), passkeySource(b)) || bytes.Equal(passkeySource(a), passkeySource(request("[2001:db8:1:3::1]:443"))) {
		t.Fatal("passkey sources are not keyed by IPv6 /64")
	}
}

// From one source, a real and an invented identifier must exhaust their
// limits identically, and over-long passwords must not reach the audit log.
func TestLoginLimiterDoesNotRevealAccounts(t *testing.T) {
	f := newTxFixture(t)
	a, ctx := f.app, t.Context()
	attempt := func(peer, name, password string) int {
		r := httptest.NewRequestWithContext(ctx, http.MethodPost, "/api/login", nil)
		r.RemoteAddr = peer
		r.SetBasicAuth(name, password)
		_, _, err := a.authenticate(ctx, a.db, r)
		var p problem
		if !errors.As(err, &p) {
			t.Fatalf("unexpected result: %v", err)
		}
		return p.code
	}
	sequence := func(peer, name string) string {
		var out []string
		for range 13 {
			out = append(out, http.StatusText(attempt(peer, name, "wrong-password")))
		}
		return strings.Join(out, ",")
	}
	// Windows are per minute. A run that crosses a boundary is repeated once
	// from fresh sources.
	for try := 0; ; try++ {
		peer := fmt.Sprintf("192.0.2.%d:1000", 10+2*try)
		other := fmt.Sprintf("192.0.2.%d:1000", 11+2*try)
		known, unknown := sequence(peer, "leitung"), sequence(other, "nobody-here")
		// Both start with ordinary rejections and reach the limit together.
		if known == unknown && strings.HasPrefix(known, http.StatusText(401)) && strings.HasSuffix(known, http.StatusText(429)) {
			break
		}
		if try == 1 {
			t.Fatalf("limiter responses differ:\nknown   %s\nunknown %s", known, unknown)
		}
	}
	before := f.value("SELECT count(*)::text FROM audit WHERE action='Anmeldung abgewiesen'")
	for range 5 {
		r := httptest.NewRequestWithContext(ctx, http.MethodPost, "/api/login", nil)
		r.RemoteAddr = "192.0.2.42:1000"
		r.SetBasicAuth("leitung", strings.Repeat("x", 73))
		if _, err := a.login(ctx, httptest.NewRecorder(), r); err == nil {
			t.Fatal("an over-long password was accepted")
		}
	}
	if after := f.value("SELECT count(*)::text FROM audit WHERE action='Anmeldung abgewiesen'"); after != before {
		t.Fatalf("over-long passwords added denied-login rows: %s -> %s", before, after)
	}
	// The older authenticator setup with Basic credentials records a refused
	// password as /api/login does, and an over-long one not at all.
	mfa := func(password string) {
		r := httptest.NewRequestWithContext(ctx, http.MethodPost, "/api/mfa", strings.NewReader("{}"))
		r.RemoteAddr = "192.0.2.43:1000"
		r.SetBasicAuth("leitung", password)
		if _, err := a.mfa(ctx, httptest.NewRecorder(), r); err == nil {
			t.Fatal("a wrong password was accepted for the authenticator setup")
		}
	}
	mfa(strings.Repeat("x", 73))
	if after := f.value("SELECT count(*)::text FROM audit WHERE action='Anmeldung abgewiesen'"); after != before {
		t.Fatalf("an over-long setup password added a denied-login row: %s -> %s", before, after)
	}
	mfa("wrong-password")
	if after := f.value("SELECT (count(*)-$1::int)::text FROM audit WHERE action='Anmeldung abgewiesen'", before); after != "1" {
		t.Fatalf("a refused setup password added %s denied-login rows, want 1", after)
	}
}

// A wrong Basic password must not take the account row while bcrypt runs, so
// account writes are not delayed by unauthenticated sign-in attempts. The
// row is held for the whole attempt: the refusal must not wait for it.
func TestBasicSignInDoesNotLockTheAccountRow(t *testing.T) {
	f := newTxFixture(t)
	a, ctx := f.app, t.Context()
	tx, err := f.owner.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	if _, err = tx.Exec(ctx, "SELECT 1 FROM users WHERE name='leitung' FOR UPDATE"); err != nil {
		t.Fatal(err)
	}
	done := make(chan error, 1)
	go func() {
		r := httptest.NewRequestWithContext(ctx, http.MethodPost, "/api/access", nil)
		r.RemoteAddr = "192.0.2.77:1000"
		r.SetBasicAuth("leitung", "wrong-password")
		_, _, err := a.authenticate(ctx, a.db, r)
		done <- err
	}()
	select {
	case err := <-done:
		var p problem
		if !errors.As(err, &p) || p.code != 401 {
			t.Fatalf("wrong password returned %v", err)
		}
	case <-time.After(20 * time.Second):
		t.Fatal("a wrong Basic password waited for the account row")
	}
}
