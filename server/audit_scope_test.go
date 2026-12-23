package main

import (
	"encoding/xml"
	"slices"
	"strconv"
	"strings"
	"testing"
)

// Who may open a workspace is shown to administrators only, although the rows
// belong to the workspace; the parts of a reason the server wrote are shown,
// anybody's own words are withheld.
func TestAuditHidesGrantsFromOthers(t *testing.T) {
	f := newTxFixture(t)
	year := f.atomic(f.app.years, "/api/years", fiscalYear{Name: "Audit scope", Starts: "2704-01-01", Ends: "2704-12-31"}).(fiscalYear)
	f.event = f.atomic(f.app.events, "/api/events", event{Name: "Synthetic scope", Year: year.ID, Starts: "2704-05-01", Ends: "2704-05-01"}).(event).ID
	reader := auditReaderSession(t, f)
	for _, action := range []string{"grant Sensitive detail withheld.", "revoke Sensitive detail withheld.", "Zugriff zugewiesen", "Benutzer zugewiesen", "Synthetic visible"} {
		f.value("INSERT INTO audit(event,username,action,subject) VALUES($1,'leitung',$2,'synthetic') RETURNING id::text", f.event, action)
	}
	feed := func(path string) []auditEntry {
		t.Helper()
		out, err := f.request(t.Context(), f.app.adminAudit, path, nil)
		if err != nil {
			t.Fatal(err)
		}
		return out.(map[string]any)["rows"].([]auditEntry)
	}
	grants := func(rows []auditEntry) (n int, visible bool) {
		for _, row := range rows {
			if row.EntityType == "grants_event" || strings.HasPrefix(row.Action, "Access ") || row.Action == "User assigned" {
				n++
			}
			visible = visible || row.Action == "Synthetic visible"
		}
		return n, visible
	}
	path, admin := "/api/admin/audit?event="+f.event, f.cookie
	if n, visible := grants(feed(path)); n != 5 || !visible {
		t.Errorf("an administrator sees %d of 5 grant rows", n)
	}
	f.cookie = reader
	// A reason worded like a part the server writes is somebody's text all the same.
	worded := f.value("INSERT INTO audit(event,username,action,subject) VALUES($1,'leitung','Periode wieder geöffnet: Zugriff bis 2000-01-01','scope') RETURNING id::text", f.event)
	for _, role := range []string{"Read", "Write"} {
		f.value("UPDATE users SET role=$1 WHERE name LIKE 'decision-%' RETURNING name", role)
		rows := feed(path)
		if n, visible := grants(rows); n != 0 || !visible {
			t.Errorf("%s sees %d grant rows, the workspace's others %t", role, n, visible)
		}
		if !slices.ContainsFunc(rows, func(row auditEntry) bool {
			return strconv.FormatInt(row.ID, 10) == worded && row.Reason == auditWithheld
		}) {
			t.Errorf("%s reads a reason worded like the server's: %+v", role, rows)
		}
	}
	f.cookie = admin
	f.value("INSERT INTO audit(username,action,subject) VALUES('leitung','Benutzer angelegt · Rolle Read · Zugriff bis 2704-12-31 · synthetic words','scope') RETURNING id::text")
	f.value("INSERT INTO audit(username,action,subject) VALUES('leitung','Zweiter Faktor vorübergehend gesperrt','scope') RETURNING id::text")
	rows := feed("/api/admin/audit")
	if !slices.ContainsFunc(rows, func(row auditEntry) bool {
		return row.Action == "User created" && row.Reason == "Rolle Read · Zugriff bis 2704-12-31 · Sensitive detail withheld."
	}) || !slices.ContainsFunc(rows, func(row auditEntry) bool { return row.Action == "Second factor locked for a while" }) {
		t.Errorf("the account rows read %+v", rows[:2])
	}
	// A reason that counted as one is kept, also where Go's own trim would
	// leave nothing of it.
	const given = "\u0085\u0085\u0085"
	tx, err := f.owner.Begin(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(t.Context())
	var kept string
	if err = auditDecision(t.Context(), tx, f.event, "leitung", "Synthetic decision", "synthetic", " "+given); err == nil {
		err = tx.QueryRow(t.Context(), "SELECT e.explanation FROM decision_evidence e JOIN audit a ON a.id=e.audit_id WHERE a.action='Synthetic decision' AND a.event=$1", f.event).Scan(&kept)
	}
	if err != nil || short(given, 3) || kept != given {
		t.Errorf("the reason %q was kept as %q: %v", given, kept, err)
	}
	if err = tx.Rollback(t.Context()); err != nil {
		t.Fatal(err)
	}
	// Whoever judges a reason before that reads it alike.
	if _, err = f.request(t.Context(), f.app.manage, "/api/manage", map[string]string{"Action": "reprint", "Target": "synthetic", "Reason": given}); err == nil || err.Error() != "Reprints are recorded without an explanation." {
		t.Errorf("a reprint took an explanation: %v", err)
	}
	if _, err = f.request(t.Context(), f.app.saveEventResult, "/api/events/results", map[string]any{"Request": uuid(), "Event": f.event, "Reason": "\uFEFF\uFEFF\uFEFF"}); err == nil || err.Error() != "Give a reason (3–500 characters)." {
		t.Errorf("a result was changed for no reason: %v", err)
	}
}

func TestTemplateRelationships(t *testing.T) {
	for target, safe := range map[string]bool{
		"media/logo.png": true, "../media/logo.png": false, " https://example.invalid/a": false, "ht&#9;tps://example.invalid/a": false,
		"&#10;//example.invalid/a": false, "file:///a": false, " ../a ": false,
	} {
		body := `<Relationships><Relationship Target="` + target + `"/></Relationships>`
		if got := safeTemplateXML(xml.NewDecoder(strings.NewReader(body))); got != safe {
			t.Errorf("%q: safe %t", target, got)
		}
	}
	if safeTemplateXML(xml.NewDecoder(strings.NewReader(`<Relationship Target="a" TargetMode=" External "/>`))) {
		t.Error("an external target with blanks was accepted")
	}
}
