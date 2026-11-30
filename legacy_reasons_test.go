package main

import "testing"

// Reasons that older releases kept as plaintext move into the protected
// decision store; only a marker remains in the runtime-readable columns and
// no audit row receives the text.
func TestLegacyReasonsMoveToProtectedEvidence(t *testing.T) {
	f := newTxFixture(t)
	a, ctx := f.app, t.Context()
	year, err := f.request(ctx, a.years, "/api/years", fiscalYear{Name: "Legacy reason year", Starts: "2095-01-01", Ends: "2095-12-31"})
	if err != nil {
		t.Fatal(err)
	}
	ledger := f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", year.(fiscalYear).ID)
	migration, err := migrations.ReadFile("migrations/045.sql")
	if err != nil {
		t.Fatal(err)
	}
	tx, err := f.owner.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	device, incident, reopen := uuid(), "Tablet lost at the gate "+secret(), "Reopened for the auditor "+secret()
	for _, sql := range []struct {
		query string
		args  []any
	}{
		{"INSERT INTO devices(id,username,event,name,secret,expires,incident,incident_state) VALUES($1,'leitung',$2,'Legacy device',''::bytea,now(),$3,'missing')", []any{device, ledger, incident}},
		{"INSERT INTO period_closures(id,period_id,version,starts,ends,reviewer,snapshot,reopened_by,reopened_reason,reopened_at) VALUES($1,'legacy-2095-01',1,'2095-01-01','2095-01-31','leitung','{}','leitung',$2,now())", []any{uuid(), reopen}},
	} {
		if _, err = tx.Exec(ctx, sql.query, sql.args...); err != nil {
			t.Fatal(err)
		}
	}
	// Twice: the second run finds only markers and adds nothing.
	for range 2 {
		if _, err = tx.Exec(ctx, string(migration)); err != nil {
			t.Fatal(err)
		}
	}
	check := func(want, query string, args ...any) {
		t.Helper()
		var got string
		if err := tx.QueryRow(ctx, query, args...).Scan(&got); err != nil || got != want {
			t.Fatalf("%s: got %q (%v), want %q", query, got, err, want)
		}
	}
	check(auditWithheld, "SELECT incident FROM devices WHERE id=$1", device)
	check("true", "SELECT (reopened_reason IS NULL)::text FROM period_closures WHERE period_id='legacy-2095-01'")
	for subject, reason := range map[string]string{device: incident, "legacy-2095-01": reopen} {
		check("1", `SELECT count(*)::text FROM audit a JOIN decision_evidence e ON e.audit_id=a.id
			WHERE a.subject=$1 AND e.explanation=$2 AND a.username='legacy/System'`, subject, reason)
		check("0", "SELECT count(*)::text FROM audit a WHERE strpos(to_jsonb(a)::text,$1)>0", reason)
	}
}
