package main

import (
	"context"
	"encoding/base32"
	"errors"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
)

// The failure count belongs to the factor it protects: a lock earned
// against one authenticator does not block its replacement.
func TestSecondFactorLockFollowsTheFactor(t *testing.T) {
	f := newTxFixture(t)
	a, ctx := f.app, t.Context()
	seal := func(seed string) string {
		sealed, err := a.totp.seal("leitung", "active", base32.StdEncoding.WithPadding(base32.NoPadding).EncodeToString([]byte(seed)))
		if err != nil {
			t.Fatal(err)
		}
		return sealed
	}
	old, replacement := seal("synthetic-old-factor-1"), seal("synthetic-new-factor-2")
	t.Cleanup(func() {
		for _, sql := range []string{"UPDATE users SET otp_last=-1 WHERE name='leitung'", "DELETE FROM otp_failures WHERE identity=$1 OR identity=$2"} {
			args := []any{}
			if strings.Contains(sql, "$1") {
				args = []any{otpBudgetKey("leitung", old), otpBudgetKey("leitung", replacement)}
			}
			if _, err := f.owner.Exec(context.Background(), sql, args...); err != nil {
				t.Error(err)
			}
		}
	})
	f.value(`INSERT INTO otp_failures(identity,failures,locked_until,updated_at)
		VALUES ($1,12,clock_timestamp()+interval '1 hour',clock_timestamp()) RETURNING 'x'`, otpBudgetKey("leitung", old))
	verify := func(factor string) error {
		tx, err := a.db.Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		defer tx.Rollback(ctx)
		return a.verifyCode(ctx, tx, "leitung", factor, "000000")
	}
	if err := verify(old); err != (problem{429, "Too many second-factor attempts. Try again later."}) {
		t.Fatalf("the locked factor returned %v, want 429", err)
	}
	var p problem
	if err := verify(replacement); !errors.As(err, &p) || p.code != 401 {
		t.Fatalf("the replacement factor inherited the lock: %v", err)
	}
}

// The user filter keeps a personal account named like an operational actor
// apart from the legacy rows, and fixed recovery facts stay visible while
// free text stays withheld.
func TestAuditFilterAndRecoveryFacts(t *testing.T) {
	f := newTxFixture(t)
	a, ctx := f.app, t.Context()
	year, err := f.request(ctx, a.years, "/api/years", fiscalYear{Name: "Audit filter year", Starts: "2098-01-01", Ends: "2098-12-31"})
	if err != nil {
		t.Fatal(err)
	}
	ledger := f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", year.(fiscalYear).ID)
	legacy := f.value("INSERT INTO audit(event,username,action,subject) VALUES($1,'legacy/System','Backup · Test','filter') RETURNING id::text", ledger)
	rows := func(query string) []auditEntry {
		t.Helper()
		out, err := f.request(ctx, a.adminAudit, "/api/admin/audit?"+query, nil)
		if err != nil {
			t.Fatal(err)
		}
		return out.(map[string]any)["rows"].([]auditEntry)
	}
	has := func(entries []auditEntry, id string) bool {
		for _, e := range entries {
			if strconv.FormatInt(e.ID, 10) == id {
				return true
			}
		}
		return false
	}
	if has(rows("event="+ledger+"&user=System"), legacy) {
		t.Fatal("filtering by System returned a legacy/System row")
	}
	if !has(rows("event="+ledger+"&user=legacy/System"), legacy) {
		t.Fatal("filtering by legacy/System lost the legacy row")
	}
	for _, tc := range []struct{ action, want string }{
		{"Passwort zurückgesetzt · Wechsel bei nächster Anmeldung · Passkeys entfernt", "Wechsel bei nächster Anmeldung · Passkeys entfernt"},
		{"Kontodaten bearbeitet · Rolle Read → Write · Free text by the admin", "Rolle Read → Write · Sensitive detail withheld."},
	} {
		id := f.value("INSERT INTO audit(username,action,subject) VALUES('leitung',$1,'kasse@example.invalid') RETURNING id::text", tc.action)
		found := rows("q=%23" + id)
		if len(found) != 1 || found[0].Reason != tc.want {
			t.Fatalf("%s: reason %+v, want %q", tc.action, found, tc.want)
		}
	}
}

// The typed projector keeps an invoice line's quantity change and masks the
// line's description; it builds on the general payload projector.
func TestTypedDeltaKeepsInvoiceQuantities(t *testing.T) {
	f := newTxFixture(t)
	delta := f.value(`SELECT audit_typed_payload_delta(
		'{"Lines":[{"QuantityMilli":1000,"UnitCents":250,"Description":"private line"}]}'::jsonb,
		'{"Lines":[{"QuantityMilli":2000,"UnitCents":250,"Description":"private line"}]}'::jsonb,'invoice','invoice')::text`)
	if !strings.Contains(delta, "QuantityMilli") || !strings.Contains(delta, "1000") || !strings.Contains(delta, "2000") || strings.Contains(delta, "private line") {
		t.Fatalf("the invoice quantity change was lost or the description exposed: %s", delta)
	}
}

// Workspace edits go through the events view to event_records, whose audit
// trigger records the changed fields with the workspace as scope.
func TestWorkspaceEditsAreCaptured(t *testing.T) {
	f := newTxFixture(t)
	a, ctx := f.app, t.Context()
	year, err := f.request(ctx, a.years, "/api/years", fiscalYear{Name: "Workspace edit year", Starts: "2099-01-01", Ends: "2099-12-31"})
	if err != nil {
		t.Fatal(err)
	}
	ledger := f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", year.(fiscalYear).ID)
	tx, err := f.owner.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	if _, err = tx.Exec(ctx, "UPDATE events SET ends='2099-12-30' WHERE id=$1", ledger); err != nil {
		t.Fatal(err)
	}
	var changes string
	if err = tx.QueryRow(ctx, "SELECT changes::text FROM audit WHERE entity_type='event_records' AND event=$1 AND action='UPDATE' ORDER BY id DESC LIMIT 1", ledger).Scan(&changes); err != nil ||
		!strings.Contains(changes, "2099-12-31") || !strings.Contains(changes, "2099-12-30") {
		t.Fatalf("the workspace edit left no field change: %q, %v", changes, err)
	}
}

// A full table of passkey ceremonies refuses a new one and never removes an
// unexpired ceremony another browser is completing.
func TestPasskeyChallengesAreNeverEvicted(t *testing.T) {
	f := newTxFixture(t)
	ctx := t.Context()
	tx, err := f.owner.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	if _, err = tx.Exec(ctx, `INSERT INTO passkey_challenges(token,kind,origin,source,label,session_data)
		SELECT sha256(convert_to('slot'||g,'UTF8')),'login','https://bonfire.example',sha256(convert_to('source'||g,'UTF8')),'','{}'::jsonb
		FROM generate_series(1,512) g`); err != nil {
		t.Fatal(err)
	}
	r := httptest.NewRequestWithContext(ctx, http.MethodPost, "/api/passkey/login/begin", nil)
	r.RemoteAddr = "203.0.113.9:4000"
	err = issuePasskeyChallenge(ctx, tx, httptest.NewRecorder(), r, "login", "https://bonfire.example", passkeyCeremony{})
	if err != (problem{429, "Too many pending passkey requests. Try again later."}) {
		t.Fatalf("a full table returned %v, want 429", err)
	}
	var left int
	if err = tx.QueryRow(ctx, "SELECT count(*) FROM passkey_challenges WHERE kind='login'").Scan(&left); err != nil || left != 512 {
		t.Fatalf("an unexpired ceremony was removed: %d left, %v", left, err)
	}
}
