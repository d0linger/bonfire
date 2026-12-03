package main

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"golang.org/x/crypto/bcrypt"
)

func TestBasicRecoveryCodeAuditFollowsTransaction(t *testing.T) {
	f := newTxFixture(t)
	ctx := t.Context()
	account := uuid()
	alias := account + "@example.invalid"
	password, recovery := secret(), secret()
	digest, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.MinCost)
	if err != nil {
		t.Fatal(err)
	}
	seed, err := f.app.totp.seal(account, "active", "JBSWY3DPEHPK3PXP")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = f.owner.Exec(ctx, "INSERT INTO users(name,login_alias,password,role,otp_secret) VALUES($1,$2,$3,'Read',$4)", account, alias, string(digest), seed); err != nil {
		t.Fatal(err)
	}
	codeID := f.value("INSERT INTO recovery_codes(username,digest) VALUES($1,$2) RETURNING audit_id::text", account, hash(recovery))
	r := httptest.NewRequestWithContext(ctx, http.MethodGet, "/api/events", nil)
	r.SetBasicAuth(alias, password)
	r.Header.Set("X-Bonfire-OTP", recovery)

	f.value("UPDATE users SET password_change_required=true WHERE name=$1 RETURNING name", account)
	_, err = f.app.events(ctx, httptest.NewRecorder(), r)
	var denied problem
	if !errors.As(err, &denied) || denied.code != http.StatusUnauthorized {
		t.Fatalf("Workspace access with a temporary password returned %v", err)
	}
	f.value("UPDATE users SET password_change_required=false WHERE name=$1 RETURNING name", account)

	tx, err := f.app.db.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(context.Background())
	if user, _, err := f.app.authenticate(ctx, tx, r); err != nil || user != account {
		t.Fatalf("Caller-owned authentication returned %q, %v", user, err)
	}
	if err := tx.Rollback(ctx); err != nil {
		t.Fatal(err)
	}
	actorQuery := "SELECT count(*)::text FROM audit WHERE entity_type='recovery_codes' AND action='DELETE' AND subject=$1"
	if got := f.value(actorQuery, codeID); got != "0" {
		t.Fatalf("Rolled-back authentication retained %s deletion records", got)
	}
	if _, err = f.app.events(ctx, httptest.NewRecorder(), r); err != nil {
		t.Fatalf("The pool-backed events endpoint could not use the rolled-back code: %v", err)
	}
	if got := f.value(actorQuery+" AND username=audit_actor_id($2)", codeID, account); got != "1" {
		t.Fatalf("Expected one recovery code deletion attributed to the account, got %s", got)
	}
	_, err = f.app.events(ctx, httptest.NewRecorder(), r)
	if !errors.As(err, &denied) || denied.code != http.StatusUnauthorized {
		t.Fatalf("Recovery-code replay returned %v", err)
	}
}
