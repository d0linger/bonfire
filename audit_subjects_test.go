package main

import (
	"net/http"
	"net/http/httptest"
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

	// A grant row as older releases wrote it: action "grant <event>", raw login.
	tx, err := f.owner.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	for _, sql := range []string{
		"ALTER TABLE audit DISABLE TRIGGER audit_normalize",
		"INSERT INTO audit(event,username,action,subject) VALUES('" + ledger + "','leitung','grant " + ledger + "','cashier@example.invalid')",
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
	found := false
	for _, row := range feed.(map[string]any)["rows"].([]auditEntry) {
		if strings.Contains(row.Subject, "@") {
			t.Fatalf("the feed shows a raw login: %+v", row)
		}
		found = found || row.Subject == want
	}
	if !found {
		t.Fatal("the historical grant row is missing its pseudonymized subject")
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

	// HEAD matches the GET route but must not record a disclosure.
	decision := f.value("SELECT coalesce(max(audit_id),0)::text FROM decision_evidence")
	disclosures := func() string {
		return f.value("SELECT count(*)::text FROM audit WHERE action='Decision explanation viewed'")
	}
	before := disclosures()
	head := httptest.NewRequestWithContext(ctx, http.MethodHead, "/api/admin/audit/decision?id="+decision, nil)
	head.AddCookie(&http.Cookie{Name: "bonfire_session", Value: f.cookie})
	if _, err = a.adminDecision(ctx, httptest.NewRecorder(), head); err != (problem{405, "Open the decision with GET."}) || disclosures() != before {
		t.Fatalf("HEAD returned %v and changed the disclosures from %s to %s", err, before, disclosures())
	}
}
