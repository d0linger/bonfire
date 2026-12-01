package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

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
		{"INSERT INTO period_closures(id,period_id,version,starts,ends,reviewer,snapshot,reopened_by,reopened_reason,reopened_at,source_event) VALUES($1,'legacy-2095-01',1,'2095-01-01','2095-01-31','leitung','{}','leitung',$2,now(),$3)", []any{uuid(), reopen, ledger}},
	} {
		if _, err = tx.Exec(ctx, sql.query, sql.args...); err != nil {
			t.Fatal(err)
		}
	}
	// Twice: the second run finds only markers and adds nothing.
	countRows := func() string {
		var n string
		if err := tx.QueryRow(ctx, "SELECT (SELECT count(*) FROM audit)::text||'/'||(SELECT count(*) FROM decision_evidence)::text").Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	var afterFirst string
	for run := range 2 {
		if _, err = tx.Exec(ctx, string(migration)); err != nil {
			t.Fatal(err)
		}
		if run == 0 {
			afterFirst = countRows()
		} else if got := countRows(); got != afterFirst {
			t.Fatalf("the second run added rows: %s, then %s", afterFirst, got)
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
	// The moved period reason keeps its workspace (event_records, which
	// also covers a workspace deleted later).
	check(ledger, `SELECT a.event::text FROM audit a JOIN decision_evidence e ON e.audit_id=a.id WHERE a.subject='legacy-2095-01'`)
	check("true", "SELECT (reopened_reason IS NULL)::text FROM period_closures WHERE period_id='legacy-2095-01'")
	for subject, reason := range map[string]string{device: incident, "legacy-2095-01": reopen} {
		check("1", `SELECT count(*)::text FROM audit a JOIN decision_evidence e ON e.audit_id=a.id
			WHERE a.subject=$1 AND e.explanation=$2 AND a.username='legacy/System'`, subject, reason)
		check("0", "SELECT count(*)::text FROM audit a WHERE strpos(to_jsonb(a)::text,$1)>0", reason)
	}
	// The seal is deferred to commit: fire it now and recompute both moved
	// rows' seals the way chainChecks does, explanation included.
	if _, err = tx.Exec(ctx, "SET CONSTRAINTS ALL IMMEDIATE"); err != nil {
		t.Fatal(err)
	}
	check("2", `SELECT count(*)::text FROM audit a JOIN decision_evidence e ON e.audit_id=a.id JOIN audit_seals s ON s.audit_id=a.id
		WHERE a.subject IN ($1,'legacy-2095-01') AND s.digest=audit_row_hash(coalesce((SELECT p.digest FROM audit_seals p
		WHERE p.lane=s.lane AND p.position=s.position-1),''::bytea),s.lane,s.position,a,s.history_limit,s.has_operation)`, device)
}

// An incident from before migration 039 keeps its snapshot reference after
// 045 moved the reason: the administrator snapshot links the moved evidence,
// a reader sees only the state, and the disclosure returns the reason.
func TestMovedIncidentReasonStaysLinkedInSnapshots(t *testing.T) {
	f := newTxFixture(t)
	a, ctx := f.app, t.Context()
	year, err := f.request(ctx, a.years, "/api/years", fiscalYear{Name: "Moved reason year", Starts: "2097-01-01", Ends: "2097-12-31"})
	if err != nil {
		t.Fatal(err)
	}
	ledger := f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", year.(fiscalYear).ID)
	f.event = ledger // auditReaderSession grants the reader this workspace
	migration, err := migrations.ReadFile("migrations/045.sql")
	if err != nil {
		t.Fatal(err)
	}
	device, reason := uuid(), "Lost at the gate "+secret()
	// Committed, as an upgraded installation would have it: the incident row
	// of an older release has no evidence, the reason sits in the column.
	for _, step := range []struct {
		query string
		args  []any
	}{
		{"INSERT INTO devices(id,username,event,name,secret,expires,incident,incident_state) VALUES($1,'leitung',$2,'Moved device',''::bytea,now(),$3,'missing')", []any{device, ledger, reason}},
		{"INSERT INTO audit(event,username,action,subject) VALUES($1,'leitung','Gerät vermisst · Sensitive detail withheld.',$2)", []any{ledger, device}},
		{string(migration), nil},
	} {
		if _, err = f.owner.Exec(ctx, step.query, step.args...); err != nil {
			t.Fatal(err)
		}
	}
	snapshot := func(cookie string) deviceInfo {
		t.Helper()
		r := httptest.NewRequestWithContext(ctx, http.MethodPost, "/api/online?event="+ledger, strings.NewReader("{}"))
		r.AddCookie(&http.Cookie{Name: "bonfire_session", Value: cookie})
		out, err := a.syncEvent(ctx, httptest.NewRecorder(), r)
		if err != nil {
			t.Fatal(err)
		}
		raw, err := json.Marshal(out)
		if err != nil {
			t.Fatal(err)
		}
		if strings.Contains(string(raw), reason) {
			t.Fatal("a snapshot exposed the moved reason")
		}
		for _, item := range out.(map[string]any)["devices"].([]deviceInfo) {
			if item.ID == device {
				return item
			}
		}
		t.Fatal("the incident device is missing from the snapshot")
		return deviceInfo{}
	}
	if reader := snapshot(auditReaderSession(t, f)); reader.InitialDecision != "" || reader.IncidentState != "missing" {
		t.Fatalf("a reader received a decision reference or lost the state: %+v", reader)
	}
	admin := snapshot(f.cookie)
	if admin.InitialDecision == "" || admin.IncidentState != "missing" {
		t.Fatalf("the moved reason is not linked to the incident: %+v", admin)
	}
	got, err := f.request(ctx, a.adminDecision, "/api/admin/audit/decision?id="+admin.InitialDecision, nil)
	if err != nil || got.(map[string]string)["explanation"] != reason {
		t.Fatalf("the linked decision does not disclose the moved reason: %v, %v", got, err)
	}
}
