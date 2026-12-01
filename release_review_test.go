package main

import (
	"context"
	"encoding/base32"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"time"

	"github.com/jackc/pgx/v5"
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
	// A code that no step of either factor produces right now.
	valid := map[string]bool{}
	now := time.Now().Unix() / 30
	for _, seed := range []string{"synthetic-old-factor-1", "synthetic-new-factor-2"} {
		encoded := base32.StdEncoding.WithPadding(base32.NoPadding).EncodeToString([]byte(seed))
		for step := now - 2; step <= now+3; step++ {
			valid[syntheticTOTP(encoded, step)] = true
		}
	}
	wrong := "000000"
	for candidate := 0; valid[wrong]; candidate++ {
		wrong = fmt.Sprintf("%06d", candidate)
	}
	verify := func(factor string) error {
		tx, err := a.db.Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		defer tx.Rollback(ctx)
		return a.verifyCode(ctx, tx, "leitung", factor, wrong)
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
	// A personal account named System is pseudonymized on insert.
	personal := f.value("INSERT INTO audit(event,username,action,subject) VALUES($1,'System','Backup · Test','filter') RETURNING id::text", ledger)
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
	if found := rows("event=" + ledger + "&user=System"); has(found, legacy) || !has(found, personal) {
		t.Fatal("filtering by System must return the personal row only")
	}
	if found := rows("event=" + ledger + "&user=legacy/System"); !has(found, legacy) || has(found, personal) {
		t.Fatal("filtering by legacy/System must return the legacy row only")
	}
	// Legacy rows: free text after a legacy action stays withheld, an edit
	// subject that is not a canonical UUID is withheld, and an event by the
	// legacy System actor keeps System as its source.
	tx, err := f.owner.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	var reprint, edit, system string
	for _, step := range []struct {
		sql  string
		into *string
	}{
		{"ALTER TABLE audit DISABLE TRIGGER audit_normalize", nil},
		{"INSERT INTO audit(event,username,action,subject) VALUES('" + ledger + "','leitung','reprint the customer called about it','7') RETURNING id::text", &reprint},
		{"INSERT INTO audit(event,username,action,subject) VALUES('" + ledger + "','leitung','Veranstaltung bearbeitet','" + strings.Repeat("a", 36) + "') RETURNING id::text", &edit},
		{"INSERT INTO audit(event,username,action,subject) VALUES('" + ledger + "','System','Backup · Legacy','job') RETURNING id::text", &system},
		{"SET CONSTRAINTS audit_seal IMMEDIATE", nil},
		{"ALTER TABLE audit ENABLE TRIGGER audit_normalize", nil},
	} {
		if step.into != nil {
			err = tx.QueryRow(ctx, step.sql).Scan(step.into)
		} else {
			_, err = tx.Exec(ctx, step.sql)
		}
		if err != nil {
			t.Fatal(err)
		}
	}
	if err = tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	seen := map[string]bool{}
	for _, entry := range rows("event=" + ledger) {
		seen[strconv.FormatInt(entry.ID, 10)] = true
		switch strconv.FormatInt(entry.ID, 10) {
		case reprint:
			if strings.Contains(entry.Action+entry.Reason+entry.Subject, "customer") || entry.Reason != "Sensitive detail withheld." {
				t.Fatalf("a legacy reprint exposed its free text: %+v", entry)
			}
		case edit:
			if entry.Subject != "Sensitive detail withheld." {
				t.Fatalf("a non-UUID edit subject was shown: %+v", entry)
			}
		case system:
			if entry.Source != "System" {
				t.Fatalf("a legacy System event lost its source: %+v", entry)
			}
		}
	}
	for _, id := range []string{reprint, edit, system} {
		if !seen[id] {
			t.Fatalf("legacy row %s is missing from the feed", id)
		}
	}
	if legacyAuditAction("reprint the customer called about it") != "reprint" {
		t.Fatal("the workspace tail keeps a legacy reprint's free text")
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

// The backup tools get the settings pgx resolved, not libpq's own defaults:
// the connection timeout and application name from DATABASE_URL win over the
// environment, and GSS encryption is off because pgx cannot use it.
func TestBackupToolEnvUsesPgxSettings(t *testing.T) {
	certDir := isolateBackupTLS(t)
	t.Setenv("PGCONNECT_TIMEOUT", "2")
	url := "postgres://u@db.example/x?sslmode=require&connect_timeout=30&application_name=bonfire-backup"
	cfg, err := pgx.ParseConfig(url)
	if err != nil {
		t.Fatal(err)
	}
	env, err := backupToolEnv(cfg, url, certDir, os.Getenv, []string{"PGCONNECT_TIMEOUT"})
	if err != nil || backupEnvValue(env, "PGCONNECT_TIMEOUT") != "30" || backupEnvValue(env, "PGAPPNAME") != "bonfire-backup" || backupEnvValue(env, "PGGSSENCMODE") != "disable" {
		t.Fatalf("the tools do not get pgx's settings: %q, %v", env, err)
	}
	for _, name := range []string{"PGTZ", "PGOPTIONS", "PGTARGETSESSIONATTRS"} {
		if _, err := backupEnvironment([]string{name}, func(string) string { return "x" }); err == nil {
			t.Errorf("%s was accepted although only pgx would apply it", name)
		}
	}
}

// A zoned proxy address cannot match a peer prefix and is refused at start.
func TestTrustedProxiesRefuseZonedAddresses(t *testing.T) {
	if _, err := parseTrustedProxies("fe80::1%eth0"); err == nil {
		t.Fatal("a zoned proxy address was accepted")
	}
	if _, err := parseTrustedProxies("fe80::1"); err != nil {
		t.Fatalf("an unzoned address was refused: %v", err)
	}
}

// The typed projector keeps an invoice line's quantity change and masks the
// line's description; it builds on the general payload projector.
func TestTypedDeltaKeepsInvoiceQuantities(t *testing.T) {
	f := newTxFixture(t)
	delta := f.value(`SELECT audit_typed_payload_delta(
		'{"Lines":[{"QuantityMilli":1000,"UnitCents":250,"Description":"private line"}]}'::jsonb,
		'{"Lines":[{"QuantityMilli":2000,"UnitCents":250,"Description":"private line"}]}'::jsonb,'invoice','invoice')::text`)
	var change map[string]struct {
		Old json.RawMessage `json:"old_value"`
		New json.RawMessage `json:"new_value"`
	}
	if err := json.Unmarshal([]byte(delta), &change); err != nil {
		t.Fatal(err)
	}
	quantity := change["data.Lines[0].QuantityMilli"]
	if string(quantity.Old) != "1000" || string(quantity.New) != "2000" || strings.Contains(delta, "private line") {
		t.Fatalf("the invoice quantity change was lost, reversed or the description exposed: %s", delta)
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
	var left, total int
	if err = tx.QueryRow(ctx, `SELECT count(*) FILTER (WHERE token IN (SELECT sha256(convert_to('slot'||g,'UTF8')) FROM generate_series(1,512) g)),count(*)
		FROM passkey_challenges WHERE kind='login'`).Scan(&left, &total); err != nil || left != 512 || total != 512 {
		t.Fatalf("an unexpired ceremony was removed or replaced: %d of 512 left, %d in total, %v", left, total, err)
	}
}
