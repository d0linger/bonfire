package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"
)

// A request without a live session must be refused before it can queue for
// the installation-wide exclusive lock. A held shared lock would otherwise
// make it wait, and every later shared writer would queue behind it.
func TestAnonymousRequestsDoNotQueueForInstallationLock(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	holder, err := f.owner.Begin(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	defer holder.Rollback(context.Background())
	if _, err = holder.Exec(t.Context(), "SELECT pg_advisory_xact_lock_shared(751025)"); err != nil {
		t.Fatal(err)
	}
	id := uuid()
	details := map[string]string{"Name": "Synthetic", "Starts": "2077-01-01", "Ends": "2077-02-01"}
	for _, tc := range []struct {
		name string
		fn   endpoint
		path string
		body any
	}{
		{"admin users", a.editAdminUser, "/api/admin/users", map[string]any{}},
		{"access", a.access, "/api/access", map[string]string{"Name": "leitung", "Event": id, "Action": "grant", "Reason": "Synthetic"}},
		{"legacy users", a.user, "/api/users", map[string]any{}},
		{"event delete", a.deleteEvent, "/api/events/delete", map[string]string{"Event": id}},
		{"event edit", a.editEvent, "/api/events/edit", map[string]any{"Event": id, "Updated": details}},
		{"year edit", a.editYear, "/api/years/edit", map[string]any{"Year": id, "Updated": details}},
		{"fire accounts", a.fireAccounts, "/api/fire-accounts", map[string]any{}},
		{"manage", a.manage, "/api/manage", map[string]any{}},
		{"wallet catalog", a.walletCatalog, "/api/wallet-catalog", map[string]any{}},
		{"wallet links", a.saveWalletLink, "/api/events/wallet-links", map[string]any{"Event": id, "Request": uuid(), "Receipt": "r1", "SourceRevision": 1}},
		{"settlement sheet result", a.saveEventResult, "/api/events/result", map[string]any{"Event": id, "Request": uuid(), "Reason": "Synthetic"}},
		{"close year", a.syncEvent, "/api/online", map[string]any{"Action": "Geschäftsjahr abschließen"}},
	} {
		raw, _ := json.Marshal(tc.body)
		ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
		r := httptest.NewRequestWithContext(ctx, http.MethodPost, tc.path+"?event="+id, bytes.NewReader(raw))
		r.AddCookie(&http.Cookie{Name: "bonfire_session", Value: "not-a-session"})
		r.Header.Set("X-Bonfire-Event", id)
		started := time.Now()
		_, err := tc.fn(ctx, httptest.NewRecorder(), r)
		cancel()
		var p problem
		if !errors.As(err, &p) || p.code != 401 || time.Since(started) > 2*time.Second {
			t.Errorf("%s: got %v after %s, want an immediate 401", tc.name, err, time.Since(started))
		}
	}
}

// Operational audit identities and the bootstrap name cannot be created.
func TestReservedAccountNames(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	for _, name := range []string{"System", "operator", "LEITUNG", "4711", "0c6e7f4e-9b1d-4b8f-a1d2-3f5e6a7b8c9d"} {
		if _, err := f.request(t.Context(), a.editAdminUser, "/api/admin/users", changeAccount{Action: "create", Login: name, Label: name, Role: roleRead, Password: secret(), CurrentPassword: os.Getenv("BONFIRE_ADMIN_PASSWORD"), Reason: "Reserved name"}); err != fail("Invalid sign-in name, display name or role.") {
			t.Fatalf("account creation accepted reserved name %s: %v", name, err)
		}
		if _, err := f.request(t.Context(), a.user, "/api/users", map[string]string{"Name": name, "Password": secret(), "Role": roleRead, "CurrentPassword": os.Getenv("BONFIRE_ADMIN_PASSWORD")}); err != fail("Invalid name, role or password.") {
			t.Fatalf("legacy account creation accepted reserved name %s: %v", name, err)
		}
	}
}

// A legacy Basic administrator call is verified before its transaction and
// still completes under the installation lock.
func TestLegacyBasicAdministratorAccess(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	year, err := f.request(t.Context(), a.years, "/api/years", fiscalYear{Name: "Basic year", Starts: "2093-01-01", Ends: "2093-12-31"})
	if err != nil {
		t.Fatal(err)
	}
	ledger := f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", year.(fiscalYear).ID)
	raw, _ := json.Marshal(map[string]string{"Name": "leitung", "Event": ledger, "Action": "grant", "Reason": "Legacy client"})
	r := httptest.NewRequestWithContext(t.Context(), http.MethodPost, "/api/access", bytes.NewReader(raw))
	r.SetBasicAuth("leitung", os.Getenv("BONFIRE_ADMIN_PASSWORD"))
	if _, err := a.access(t.Context(), httptest.NewRecorder(), r); err != nil {
		t.Fatalf("legacy Basic access call failed: %v", err)
	}
	if f.value("SELECT count(*)::text FROM grants_event WHERE username='leitung' AND event=$1", ledger) != "1" {
		t.Fatal("the legacy grant was not stored")
	}
	// A password reset between verification and the lock voids the proof.
	tx, err := a.db.Begin(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(t.Context())
	r = httptest.NewRequestWithContext(t.Context(), http.MethodPost, "/api/access", nil)
	r.SetBasicAuth("leitung", os.Getenv("BONFIRE_ADMIN_PASSWORD"))
	var digest string
	var revision int64
	if err = tx.QueryRow(t.Context(), "SELECT password,account_revision FROM users WHERE name='leitung'").Scan(&digest, &revision); err != nil {
		t.Fatal(err)
	}
	stale := basicProof{"leitung", "$2a$12$replaced-before-the-lock", revision}
	if _, err := a.authenticatedAdministrator(t.Context(), tx, r, stale, "", ""); err != (problem{401, "Sign-in failed."}) {
		t.Fatalf("a proof for a replaced password was accepted: %v", err)
	}
	// A second-factor reset raises the revision and voids the proof too.
	stale = basicProof{"leitung", digest, revision - 1}
	if _, err := a.authenticatedAdministrator(t.Context(), tx, r, stale, "", ""); err != (problem{401, "Sign-in failed."}) {
		t.Fatalf("a proof from before a second-factor change was accepted: %v", err)
	}
	if _, err := a.authenticatedAdministrator(t.Context(), tx, r, basicProof{"leitung", digest, revision}, "", ""); err != nil {
		t.Fatalf("a current proof was refused: %v", err)
	}
	r = httptest.NewRequestWithContext(t.Context(), http.MethodPost, "/api/access", bytes.NewReader(raw))
	r.SetBasicAuth("leitung", "wrong-password")
	if _, err := a.access(t.Context(), httptest.NewRecorder(), r); err == nil {
		t.Fatal("a wrong Basic password was accepted")
	}
}

// A session that expires while an online write waits for the event lock
// cannot create the device or accept the write.
func TestOnlineWriteRechecksSessionAfterEventLock(t *testing.T) {
	f := newTxFixture(t)
	a, ctx := f.app, t.Context()
	year, err := f.request(ctx, a.years, "/api/years", fiscalYear{Name: "Session expiry year", Starts: "2094-01-01", Ends: "2094-12-31"})
	if err != nil {
		t.Fatal(err)
	}
	ledger := f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", year.(fiscalYear).ID)
	holder, err := f.owner.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer holder.Rollback(ctx)
	if _, err = holder.Exec(ctx, "SELECT 1 FROM events WHERE id=$1 FOR UPDATE", ledger); err != nil {
		t.Fatal(err)
	}
	done := make(chan error, 1)
	go func() {
		tx, err := a.db.Begin(ctx)
		if err != nil {
			done <- err
			return
		}
		defer tx.Rollback(ctx)
		r := httptest.NewRequestWithContext(ctx, http.MethodPost, "/api/online", nil)
		r.AddCookie(&http.Cookie{Name: "bonfire_session", Value: f.cookie})
		_, err = onlineWorkspace(ctx, tx, r, ledger, false)
		if err == nil {
			err = tx.Commit(ctx)
		}
		done <- err
	}()
	for i := 0; f.value("SELECT count(*)::text FROM pg_stat_activity WHERE wait_event_type='Lock' AND query LIKE '%FROM events e WHERE e.id=%FOR UPDATE%'") == "0"; i++ {
		if i > 200 {
			t.Fatal("the online write never waited for the event lock")
		}
		time.Sleep(25 * time.Millisecond)
	}
	f.value("UPDATE sessions SET expires=clock_timestamp()-interval '1 second' WHERE token=$1 RETURNING 'x'", hash(f.cookie))
	t.Cleanup(func() {
		_, _ = f.owner.Exec(context.Background(), "UPDATE sessions SET expires=now()+interval '1 hour' WHERE token=$1", hash(f.cookie))
	})
	if err = holder.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	if err = <-done; err != (problem{401, "Sign in again."}) {
		t.Fatalf("an online write continued after its session expired: %v", err)
	}
	if f.value("SELECT count(*)::text FROM devices WHERE event=$1 AND online_actor", ledger) != "0" {
		t.Fatal("an expired session created an online device")
	}
}

// A Write account demoted to Read while its device preparation waits for the
// installation lock is checked as Read: without a grant it gets no device.
func TestDevicePreparationRereadsRoleUnderLock(t *testing.T) {
	f := newTxFixture(t)
	a, ctx := f.app, t.Context()
	year, err := f.request(ctx, a.years, "/api/years", fiscalYear{Name: "Demotion year", Starts: "2088-01-01", Ends: "2088-12-31"})
	if err != nil {
		t.Fatal(err)
	}
	ledger := f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", year.(fiscalYear).ID)
	writer, cookie := "demoted-"+secret()[:8], secret()
	f.value("INSERT INTO users(name,password,role) VALUES($1,'synthetic','Write') RETURNING name", writer)
	f.value("INSERT INTO sessions(token,username,expires) VALUES($1,$2,now()+interval '1 hour') RETURNING username", hash(cookie), writer)
	holder, err := f.owner.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer holder.Rollback(ctx)
	if _, err = holder.Exec(ctx, "SELECT pg_advisory_xact_lock(751025)"); err != nil {
		t.Fatal(err)
	}
	if _, err = holder.Exec(ctx, "UPDATE users SET role='Read' WHERE name=$1", writer); err != nil {
		t.Fatal(err)
	}
	done := make(chan error, 1)
	go func() {
		raw, _ := json.Marshal(map[string]string{"Event": ledger, "Name": "Synthetic device"})
		r := httptest.NewRequestWithContext(ctx, http.MethodPost, "/api/prepare", bytes.NewReader(raw))
		r.AddCookie(&http.Cookie{Name: "bonfire_session", Value: cookie})
		_, err := a.prepare(ctx, httptest.NewRecorder(), r)
		done <- err
	}()
	// Authentication has read the role Write; the request now waits for the lock.
	for i := 0; f.value("SELECT count(*)::text FROM pg_stat_activity WHERE wait_event_type='Lock' AND query LIKE '%pg_advisory_xact_lock_shared(751025)%'") == "0"; i++ {
		if i > 200 {
			t.Fatal("the device preparation never waited for the installation lock")
		}
		time.Sleep(25 * time.Millisecond)
	}
	if err = holder.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	if err = <-done; err != (problem{403, "The event is locked or has not been assigned to you."}) {
		t.Fatalf("a demoted account prepared a device with its former role: %v", err)
	}
	if f.value("SELECT count(*)::text FROM devices WHERE username=$1", writer) != "0" {
		t.Fatal("a demoted account received a device")
	}
}

// Administrative recovery removes standing passkeys; session revocation and
// re-enabling keep them.
func TestAdminRecoveryRemovesPasskeys(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	user := "passkey-holder@example.invalid"
	q := changeAccount{Action: "create", Login: user, Label: "Passkey holder", Role: roleRead, Password: secret(), CurrentPassword: os.Getenv("BONFIRE_ADMIN_PASSWORD"), Reason: "Synthetic account"}
	if _, err := f.request(t.Context(), a.editAdminUser, "/api/admin/users", q); err != nil {
		t.Fatal(err)
	}
	q.ID, q.Version = user, 1
	for _, action := range []string{"password", "mfa", "disable", "enable", "sessions"} {
		credential := f.value(`INSERT INTO passkeys(id,username,rp_id,name,credential_id,credential)
			VALUES(gen_random_uuid(),$1,'localhost','Synthetic key',convert_to(gen_random_uuid()::text,'UTF8'),'{}'::jsonb) RETURNING id::text`, user)
		q.Action = action
		if _, err := f.request(t.Context(), a.editAdminUser, "/api/admin/users", q); err != nil {
			t.Fatalf("%s: %v", action, err)
		}
		q.Version++
		want := map[bool]string{true: "1", false: "0"}[action == "enable" || action == "sessions"]
		if kept := f.value("SELECT count(*)::text FROM passkeys WHERE id=$1::uuid", credential); kept != want {
			t.Fatalf("passkey count after %s: got %s, want %s", action, kept, want)
		}
		f.value("WITH d AS (DELETE FROM passkeys WHERE username=$1 RETURNING 1) SELECT count(*)::text FROM d", user)
	}
}

// The lock bound always leaves part of any pool of two or more connections
// free, whatever pool_max_conns sets.
func TestLockSlotsLeavePoolCapacity(t *testing.T) {
	for _, tc := range []struct {
		pool int32
		want int
	}{{1, 1}, {2, 1}, {3, 1}, {4, 2}, {8, 4}, {10, 5}} {
		if got := lockSlotCount(tc.pool); got != tc.want || (tc.pool >= 2 && got >= int(tc.pool)) {
			t.Errorf("pool %d: %d lock slots, want %d", tc.pool, got, tc.want)
		}
	}
}

// A sign-in waiting for another sign-in's account lock holds a connection
// only within the small lock bound. Beyond it, sign-ins are refused at once,
// and the pool keeps serving other requests while the bounded ones wait.
func TestSignInLockWaitsAreBounded(t *testing.T) {
	f := newTxFixture(t)
	a, ctx := f.app, t.Context()
	holder, err := f.owner.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer holder.Rollback(ctx)
	if _, err = holder.Exec(ctx, "SELECT 1 FROM users WHERE name='leitung' FOR UPDATE"); err != nil {
		t.Fatal(err)
	}
	// Explicit bounds keep the test independent of the host's CPU count (the
	// fixture pool size): every attempt hashes, two may wait for the lock.
	const attempts = 6
	a.verificationSlots = make(chan struct{}, attempts)
	a.lockSlots = make(chan struct{}, 2)
	results := make(chan error, attempts)
	for i := range attempts {
		go func() {
			r := httptest.NewRequestWithContext(ctx, http.MethodGet, "/api/events", nil)
			r.RemoteAddr = fmt.Sprintf("198.51.100.%d:4000", 10+i)
			r.SetBasicAuth("leitung", os.Getenv("BONFIRE_ADMIN_PASSWORD"))
			_, _, _, err := a.authenticateDigest(ctx, a.db, r)
			results <- err
		}()
	}
	busy := problem{429, "Sign-in is busy. Try again shortly."}
	for range attempts - cap(a.lockSlots) {
		select {
		case err := <-results:
			if err != busy {
				t.Fatalf("a sign-in beyond the lock bound returned %v, want %v", err, busy)
			}
		case <-time.After(30 * time.Second):
			t.Fatal("sign-ins beyond the lock bound waited for the account lock")
		}
	}
	pingCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	var one int
	if err = a.db.QueryRow(pingCtx, "SELECT 1").Scan(&one); err != nil {
		t.Fatalf("waiting sign-ins exhausted the pool: %v", err)
	}
	if err = holder.Rollback(ctx); err != nil {
		t.Fatal(err)
	}
	for range cap(a.lockSlots) {
		select {
		case err := <-results:
			if err != nil {
				t.Fatalf("a bounded sign-in failed after the lock was released: %v", err)
			}
		case <-time.After(30 * time.Second):
			t.Fatal("a bounded sign-in never finished")
		}
	}
}

// Interactive logins open their own transaction before authenticating; they
// take the same lock bound, so concurrent logins waiting for one account lock
// cannot exhaust the pool either.
func TestInteractiveLoginLockWaitsAreBounded(t *testing.T) {
	f := newTxFixture(t)
	a, ctx := f.app, t.Context()
	const attempts = 6
	a.verificationSlots = make(chan struct{}, attempts)
	a.lockSlots = make(chan struct{}, 2)
	holder, err := f.owner.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer holder.Rollback(ctx)
	if _, err = holder.Exec(ctx, "SELECT 1 FROM users WHERE name='leitung' FOR UPDATE"); err != nil {
		t.Fatal(err)
	}
	results := make(chan error, attempts)
	for i := range attempts {
		go func() {
			r := httptest.NewRequestWithContext(ctx, http.MethodPost, "/api/login", strings.NewReader("{}"))
			r.RemoteAddr = fmt.Sprintf("198.51.100.%d:4100", 40+i)
			r.SetBasicAuth("leitung", os.Getenv("BONFIRE_ADMIN_PASSWORD"))
			_, err := a.login(ctx, httptest.NewRecorder(), r)
			results <- err
		}()
	}
	busy := problem{429, "Sign-in is busy. Try again shortly."}
	for range attempts - cap(a.lockSlots) {
		select {
		case err := <-results:
			if err != busy {
				t.Fatalf("a login beyond the lock bound returned %v, want %v", err, busy)
			}
		case <-time.After(30 * time.Second):
			t.Fatal("logins beyond the lock bound waited for the account lock")
		}
	}
	pingCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	var one int
	if err = a.db.QueryRow(pingCtx, "SELECT 1").Scan(&one); err != nil {
		t.Fatalf("waiting logins exhausted the pool: %v", err)
	}
	if err = holder.Rollback(ctx); err != nil {
		t.Fatal(err)
	}
	for range cap(a.lockSlots) {
		select {
		case err := <-results:
			if err != nil {
				t.Fatalf("a bounded login failed after the lock was released: %v", err)
			}
		case <-time.After(30 * time.Second):
			t.Fatal("a bounded login never finished")
		}
	}
}
