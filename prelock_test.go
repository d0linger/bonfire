package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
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
	for _, name := range []string{"System", "operator", "LEITUNG"} {
		if _, err := f.request(t.Context(), a.editAdminUser, "/api/admin/users", changeAccount{Action: "create", Login: name, Label: name, Role: roleRead, Password: secret(), CurrentPassword: os.Getenv("BONFIRE_ADMIN_PASSWORD"), Reason: "Reserved name"}); err != fail("Invalid sign-in name, display name or role.") {
			t.Fatalf("account creation accepted reserved name %s: %v", name, err)
		}
		if _, err := f.request(t.Context(), a.user, "/api/users", map[string]string{"Name": name, "Password": secret(), "Role": roleRead, "CurrentPassword": os.Getenv("BONFIRE_ADMIN_PASSWORD")}); err != fail("Invalid name, role or password.") {
			t.Fatalf("legacy account creation accepted reserved name %s: %v", name, err)
		}
	}
}
