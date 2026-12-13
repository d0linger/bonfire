package main

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

// Last year's event is the event this one was copied from, or else the one
// event of the same name in the fiscal year before. It carries the amounts
// of its statement and none of its texts, and an account sees it only when
// it may open both events.
func TestPreviousEvent(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	call := func(fn endpoint, path string, body any) any {
		t.Helper()
		v, err := f.request(t.Context(), fn, path, body)
		if err != nil {
			t.Fatal(path, err)
		}
		return v
	}
	earlier := call(a.years, "/api/years", fiscalYear{Name: "Lantern year one", Starts: "2391-01-01", Ends: "2391-12-31"}).(fiscalYear)
	later := call(a.years, "/api/years", fiscalYear{Name: "Lantern year two", Starts: "2392-01-01", Ends: "2392-12-31"}).(fiscalYear)
	fair := func(name string, y fiscalYear, day string) string {
		t.Helper()
		return call(a.events, "/api/events", event{Name: name, Year: y.ID, Starts: day, Ends: day}).(event).ID
	}
	post := func(workspace string, ops ...op) {
		t.Helper()
		call(a.syncEvent, "/api/online?event="+workspace, request{Ops: ops})
	}
	source := fair("Lantern fair", earlier, "2391-06-01")
	// Contacts are kept in the general cashbook.
	contact := uuid()
	post(f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", earlier.ID),
		op{ID: uuid(), Target: contact, Kind: "contact", Data: data{Label: "Lantern supplier", Date: "2391-06-01"}})
	post(source,
		op{ID: uuid(), Target: uuid(), Kind: "income", Data: data{Label: "Secret takings note", Date: "2391-06-01",
			Amount: amount(4200), Method: "Überweisung", Contact: contact, Note: "Kept to this year"}},
		op{ID: uuid(), Target: uuid(), Kind: "expense", Data: data{Label: "Tent hire", Date: "2391-06-01", Amount: amount(1500), Method: "Überweisung"}})
	// The copy names its source, a year later.
	f.event = source
	copied := f.atomic(a.manage, "/api/manage", map[string]any{"Action": "copy", "Target": "Lantern fair renamed",
		"Start": "2392-06-01", "End": "2392-06-01", "Year": later.ID, "CopyKinds": []string{"wallet"}}).(string)

	previous := func(cookie, workspace string) (map[string]any, error) {
		t.Helper()
		r := httptest.NewRequestWithContext(t.Context(), "GET", "/api/events/previous?event="+workspace, nil)
		r.AddCookie(&http.Cookie{Name: "bonfire_session", Value: cookie})
		v, err := a.previousEvent(t.Context(), httptest.NewRecorder(), r)
		if err != nil {
			return nil, err
		}
		return v.(map[string]any), nil
	}
	named := func(cookie, workspace string) string {
		t.Helper()
		out, err := previous(cookie, workspace)
		if err != nil {
			t.Fatal(err)
		}
		if e, ok := out["event"].(event); ok {
			return e.ID
		}
		return ""
	}
	out, err := previous(f.cookie, copied)
	if err != nil {
		t.Fatal(err)
	}
	if e := out["event"].(event); e.ID != source || e.Name != "Lantern fair" || out["yearName"] != "Lantern year one" {
		t.Fatalf("the copy does not name its source: %+v", out)
	}
	// Amounts and what sorts them, no texts, contacts or notes.
	var total int64
	for _, r := range out["entries"].([]row) {
		if r.Data.Label != "" || r.Data.Contact != "" || r.Data.Note != "" || r.Device != "" {
			t.Fatalf("last year's booking carries more than its amount: %+v", r)
		}
		total += *r.Data.Amount
		// The order sorts counts and cash on one day, as on the event's own page.
		if r.Data.PostingOrder <= 0 {
			t.Fatalf("last year's booking has no posting order: %+v", r)
		}
	}
	if total != 5700 || len(out["entries"].([]row)) != 2 {
		t.Fatalf("last year's statement is incomplete: %+v", out["entries"])
	}

	// Without a copy, the one event of the same name in the fiscal year before.
	harbour := fair("Harbour fest", earlier, "2391-07-01")
	harbourNow := fair("Harbour fest", later, "2392-07-01")
	if got := named(f.cookie, harbourNow); got != harbour {
		t.Fatalf("the same-named event of the year before was not found: %q", got)
	}
	// Two such events name none; nor does an event of the first year or the cashbook.
	fair("Twin fest", earlier, "2391-08-01")
	fair("Twin fest", earlier, "2391-08-02")
	ledger := f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", later.ID)
	for _, workspace := range []string{fair("Twin fest", later, "2392-08-01"), source, ledger} {
		if got := named(f.cookie, workspace); got != "" {
			t.Fatalf("%s names %s as last year's event", workspace, got)
		}
	}
	// A copy within the same fiscal year is no last year's event.
	f.event = harbourNow
	sameYear := f.atomic(a.manage, "/api/manage", map[string]any{"Action": "copy", "Target": "Harbour fest",
		"Start": "2392-07-02", "End": "2392-07-02", "Year": later.ID, "CopyKinds": []string{"wallet"}}).(string)
	if got := named(f.cookie, sameYear); got != harbour {
		t.Fatalf("a copy within the year was taken for last year's event: %q", got)
	}

	// A Read account sees last year's event only when it may open it too.
	reader := "previous-reader-" + uuid()[:8]
	f.value("INSERT INTO users(name,password,role) VALUES($1,'unused','Read') RETURNING name", reader)
	f.value("INSERT INTO grants_event(username,event) VALUES($1,$2) RETURNING username", reader, copied)
	token := secret()
	f.value("INSERT INTO sessions(token,username,expires) VALUES($1,$2,now()+interval '1 hour') RETURNING username", hash(token), reader)
	if out, err := previous(token, copied); err != nil || len(out) != 0 {
		t.Fatalf("an event the account cannot open was named: %+v %v", out, err)
	}
	f.value("INSERT INTO grants_event(username,event) VALUES($1,$2) RETURNING username", reader, source)
	if got := named(token, copied); got != source {
		t.Fatalf("a granted event was not named: %q", got)
	}
	// An event the account may not open is refused, as is a request without a session.
	if _, err := previous(token, harbourNow); err == nil {
		t.Fatal("an event without a grant was answered")
	}
	if _, err := previous("", copied); err == nil {
		t.Fatal("a request without a session was answered")
	}
}
