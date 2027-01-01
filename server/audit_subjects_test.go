package main

import (
	"net/http"
	"net/http/httptest"
	"os"
	"regexp"
	"strings"
	"testing"
)

// The feed pseudonymizes account subjects that rows sealed before migration
// 038 still hold, a disclosure keeps the decision it opened as its subject,
// and HEAD never records a disclosure.
func TestAuditSubjectsAndDisclosureRequests(t *testing.T) {
	f := newTxFixture(t)
	a, ctx := f.app, t.Context()
	year, err := f.request(ctx, a.years, "/api/years", fiscalYear{Name: "Audit subject year", Starts: "2096-01-01", Ends: "2096-12-31"})
	if err != nil {
		t.Fatal(err)
	}
	ledger := f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", year.(fiscalYear).ID)

	// Rows as older releases wrote them: a grant with action "grant <event>"
	// and a raw login, and self-service rows of number- and UUID-named accounts.
	legacyUUIDName := uuid()
	tx, err := f.owner.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	for _, sql := range []string{
		"ALTER TABLE audit DISABLE TRIGGER audit_normalize",
		"INSERT INTO audit(event,username,action,subject) VALUES('" + ledger + "','leitung','grant " + ledger + "','cashier@example.invalid')",
		// Self-service rows of accounts named like a number or a UUID, which
		// older releases allowed.
		"INSERT INTO audit(event,username,action,subject) VALUES('" + ledger + "','4711','Eigenes Passwort geändert','4711')",
		"INSERT INTO audit(event,username,action,subject) VALUES('" + ledger + "','" + legacyUUIDName + "','Eigenes Passwort geändert','" + legacyUUIDName + "')",
		// Seal the row now; ALTER TABLE refuses pending trigger events.
		"SET CONSTRAINTS audit_seal IMMEDIATE",
		"ALTER TABLE audit ENABLE TRIGGER audit_normalize",
	} {
		if _, err = tx.Exec(ctx, sql); err != nil {
			t.Fatal(err)
		}
	}
	if err = tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	feed, err := f.request(ctx, a.adminAudit, "/api/admin/audit?event="+ledger, nil)
	if err != nil {
		t.Fatal(err)
	}
	want := f.value("SELECT audit_actor_id('cashier@example.invalid')")
	pseudonyms := map[string]bool{want: false, f.value("SELECT audit_actor_id('4711')"): false, f.value("SELECT audit_actor_id($1)", legacyUUIDName): false}
	for _, row := range feed.(map[string]any)["rows"].([]auditEntry) {
		if strings.Contains(row.Subject, "@") || row.Subject == "4711" || row.Subject == legacyUUIDName {
			t.Fatalf("the feed shows a raw login: %+v", row)
		}
		if _, ok := pseudonyms[row.Subject]; ok {
			pseudonyms[row.Subject] = true
		}
	}
	for pseudonym, seen := range pseudonyms {
		if !seen {
			t.Fatalf("a historical account row is missing its pseudonym %s", pseudonym)
		}
	}

	// A disclosure by a login that equals the decision ID keeps the decision.
	check, err := f.owner.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer check.Rollback(ctx)
	var subject string
	if err = check.QueryRow(ctx, "INSERT INTO audit(username,action,subject) VALUES('42','Decision explanation viewed','42') RETURNING subject").Scan(&subject); err != nil || subject != "42" {
		t.Fatalf("a disclosure by login 42 lost its decision reference: %q, %v", subject, err)
	}
	if err = check.QueryRow(ctx, "INSERT INTO audit(username,action,subject) VALUES('leitung','Passwort zurückgesetzt','cashier@example.invalid') RETURNING subject").Scan(&subject); err != nil || subject != want {
		t.Fatalf("an account subject was not pseudonymized on insert: %q, %v", subject, err)
	}
	// New rows: a number-named account's self-service row is pseudonymized,
	// a workspace edit by a login equal to the workspace keeps the workspace.
	if err = check.QueryRow(ctx, "INSERT INTO audit(username,action,subject) VALUES('4712','Eigenes Passwort geändert','4712') RETURNING subject").Scan(&subject); err != nil || subject != f.value("SELECT audit_actor_id('4712')") {
		t.Fatalf("a number-named account's self-service row kept its raw name: %q, %v", subject, err)
	}
	if err = check.QueryRow(ctx, "INSERT INTO audit(event,username,action,subject) VALUES($1::uuid,$2,'Veranstaltung bearbeitet',$2) RETURNING subject", ledger, ledger).Scan(&subject); err != nil || subject != ledger {
		t.Fatalf("a workspace edit lost its workspace reference: %q, %v", subject, err)
	}
	// An account named exactly like its workspace is still an account in its
	// own self-service rows; only workspace actions keep the reference.
	if err = check.QueryRow(ctx, "INSERT INTO audit(event,username,action,subject) VALUES($1::uuid,$2,'Eigenes Passwort geändert',$2) RETURNING subject", ledger, ledger).Scan(&subject); err != nil || subject != f.value("SELECT audit_actor_id($1)", ledger) {
		t.Fatalf("a self-service row of an account named like its workspace kept the raw name: %q, %v", subject, err)
	}

	// HEAD matches the GET route but must not record a disclosure; GET on
	// the same decision returns it and records exactly one receipt.
	explanation := "Synthetic decision " + secret()
	// Two statements: one statement's snapshot cannot see its own function's inserts.
	f.value("SELECT (record_audit_decision($1::uuid,'leitung','Test decision · Sensitive detail withheld.','subject-test',$2) IS NULL)::text", ledger, explanation)
	decision := f.value("SELECT max(audit_id)::text FROM decision_evidence WHERE explanation=$1", explanation)
	disclosures := func() string {
		return f.value("SELECT count(*)::text FROM audit WHERE action='Decision explanation viewed' AND subject=$1", decision)
	}
	// Through the registered routes, as a browser reaches them.
	mux := http.NewServeMux()
	a.registerAdminAudit(mux)
	serve := func(method string) *httptest.ResponseRecorder {
		r := httptest.NewRequestWithContext(ctx, method, "/api/admin/audit/decision?id="+decision, nil)
		r.AddCookie(&http.Cookie{Name: "bonfire_session", Value: f.cookie})
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		return w
	}
	if w := serve(http.MethodHead); w.Code != http.StatusMethodNotAllowed || w.Header().Get("Allow") != http.MethodGet || disclosures() != "0" {
		t.Fatalf("HEAD returned %d (Allow %q) and left %s disclosures", w.Code, w.Header().Get("Allow"), disclosures())
	}
	if w := serve(http.MethodGet); w.Code != http.StatusOK || !strings.Contains(w.Body.String(), explanation) || disclosures() != "1" {
		t.Fatalf("GET returned %d %q with %s disclosures", w.Code, w.Body.String(), disclosures())
	}

	// Object-shaped subjects are never accounts by equality with the login,
	// and device bookkeeping produces no audit diff.
	if f.value(`SELECT (NOT audit_subject_is_account('Veranstaltung bearbeitet',$1,$1,NULL,$3::uuid)
		AND NOT audit_subject_is_account('Decision explanation viewed','42','42',NULL,NULL)
		AND audit_subject_is_account('Eigenes Passwort geändert','4711','4711',NULL,NULL)
		AND audit_subject_is_account('Eigenes Passwort geändert',$2,$2,NULL,NULL)
		AND audit_subject_is_account('Eigenes Passwort geändert',$1,$1,NULL,$3::uuid)
		AND NOT audit_subject_is_account('Arbeitsbereich wieder geöffnet Sensitive detail withheld.',$1,$1,NULL,$3::uuid)
		AND audit_subject_is_account('Eigenes Passwort geändert','kasse','kasse',NULL,NULL))::text`, ledger, uuid(), ledger) != "true" {
		t.Fatal("account subjects are not classified by the row's own data")
	}
	// So is whatever an administrator does to an account. A new action has to be
	// added to the function, or the log would keep the account's sign-in name.
	for _, file := range []string{"server/admin_users.go", "server/second_step.go"} {
		source, err := os.ReadFile(file)
		if err != nil {
			t.Fatal(err)
		}
		actions := regexp.MustCompile(`action = "([^"]+)"`).FindAllSubmatch(source, -1)
		if len(actions) < 2 {
			t.Fatalf("%s names no actions about accounts any more", file)
		}
		for _, action := range actions {
			if f.value("SELECT audit_subject_is_account($1,'someone','leitung',NULL,NULL)::text", string(action[1])) != "true" {
				t.Errorf("%s: the log would keep the sign-in name this is about: %s", file, action[1])
			}
		}
	}
	heartbeat, err := f.owner.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer heartbeat.Rollback(ctx)
	device := uuid()
	diffs := func() string {
		var n string
		if err := heartbeat.QueryRow(ctx, "SELECT count(*)::text FROM audit WHERE entity_type='devices' AND action='UPDATE' AND event=$1", ledger).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	if _, err = heartbeat.Exec(ctx, "INSERT INTO devices(id,username,event,name,secret,expires) VALUES($1,'leitung',$2,'Heartbeat device',''::bytea,now()+interval '1 day')", device, ledger); err != nil {
		t.Fatal(err)
	}
	if _, err = heartbeat.Exec(ctx, "UPDATE devices SET last_seen=clock_timestamp(),last_seq=last_seq+1 WHERE id=$1", device); err != nil || diffs() != "0" {
		t.Fatalf("a heartbeat produced an audit diff (%v)", err)
	}
	var changes string
	if _, err = heartbeat.Exec(ctx, "UPDATE devices SET sealed=true,last_seen=clock_timestamp(),last_seq=last_seq+1 WHERE id=$1", device); err != nil {
		t.Fatal(err)
	}
	if err = heartbeat.QueryRow(ctx, "SELECT changes::text FROM audit WHERE entity_type='devices' AND action='UPDATE' AND event=$1", ledger).Scan(&changes); err != nil ||
		!strings.Contains(changes, `"sealed"`) || strings.Contains(changes, "last_seen") || strings.Contains(changes, "last_seq") {
		t.Fatalf("sealing recorded %q (%v), want only the lifecycle change", changes, err)
	}
}
