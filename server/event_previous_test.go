package main

import (
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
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

// The cashbook is offered the sponsors of last year's cashbook, an event those
// of last year's event and the ones the cashbook kept for it. Both are given
// every receivable of the two years, so the page can tell who was asked again.
func TestSponsorRenewals(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	earlier := f.atomic(a.years, "/api/years", fiscalYear{Name: "Sponsor year one", Starts: "2393-01-01", Ends: "2393-12-31"}).(fiscalYear)
	later := f.atomic(a.years, "/api/years", fiscalYear{Name: "Sponsor year two", Starts: "2394-01-01", Ends: "2394-12-31"}).(fiscalYear)
	ledger := func(y fiscalYear) string {
		return f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", y.ID)
	}
	fair := func(name string, y fiscalYear, day string) string {
		return f.atomic(a.events, "/api/events", event{Name: name, Year: y.ID, Starts: day, Ends: day}).(event).ID
	}
	bakery := op{ID: uuid(), Target: uuid(), Kind: "contact", Data: data{Label: "Synthetic bakery", Date: "2393-01-02"}}
	f.mustBook(ledger(earlier), bakery)
	claim := func(day, label string, cents int64, change func(*data)) op {
		o := balanceEntry("sponsorship", day, cents)
		o.Data.Label = label
		if change != nil {
			change(&o.Data)
		}
		return o
	}
	harbour, other := fair("Synthetic harbour fair", earlier, "2393-06-01"), fair("Synthetic other fair", earlier, "2393-07-01")
	paid := claim("2393-03-01", "Paid for the fair", 3000, nil)
	payment, rest := balanceEntry("payment", "2393-06-01", 2000), balanceEntry("payment", "2393-06-02", 1000)
	payment.Data.Reference, rest.Data.Reference = paid.Target, paid.Target
	f.mustBook(ledger(earlier),
		claim("2393-02-01", "Board", 10000, func(v *data) {
			v.Contact, v.Fields = bakery.Target, map[string]string{"claimType": "invoice"}
			v.Lines = []position{{Description: "Board at the station", QuantityMilli: 1000, UnitCents: 10000}}
		}),
		claim("2393-02-02", "Named for the fair", 5000, func(v *data) { v.Fields = map[string]string{"event": " synthetic  HARBOUR fair "} }),
		claim("2393-02-03", "Withdrawn", 100, func(v *data) { v.Fields = map[string]string{"pledge": "Zurückgezogen"} }),
		paid, payment, rest)
	assign := func(ledger, fair string, booking op) {
		t.Helper()
		if _, err := f.request(t.Context(), a.saveEventBookings, "/api/events/bookings", eventBookingChange{Request: uuid(), Ledger: ledger, Event: fair,
			Reason: "Synthetic assignment", Entries: []eventBookingTarget{{ID: booking.Target, SourceRevision: 1}}}); err != nil {
			t.Fatal(err)
		}
	}
	// Paid in parts for two events, it counts for the one with the first ID,
	// though the other's name comes first.
	second, paidFor := fair("Synthetic summer fair", earlier, "2393-08-01"), "Synthetic summer fair"
	if second > harbour {
		f.value("UPDATE events SET name='Synthetic autumn fair' WHERE id=$1 RETURNING name", second)
		paidFor = "Synthetic harbour fair"
	}
	assign(ledger(earlier), harbour, payment)
	assign(ledger(earlier), second, rest)
	f.mustBook(harbour, claim("2393-05-01", "Banner", 2500, func(v *data) { v.Contact = bakery.Target }))
	f.mustBook(other, claim("2393-05-02", "Elsewhere", 700, nil))
	harbourNow := fair("Synthetic harbour fair", later, "2394-06-01")
	again := claim("2394-02-01", "Board again", 9000, func(v *data) {
		v.Contact, v.Fields = bakery.Target, map[string]string{"renews": "synthetic/board"}
	})
	paidAgain := balanceEntry("payment", "2394-06-01", 9000)
	paidAgain.Data.Reference = again.Target
	f.mustBook(ledger(later), again, paidAgain)
	assign(ledger(later), harbourNow, paidAgain)
	f.mustBook(harbourNow, claim("2394-05-01", "Banner again", 2600, func(v *data) { v.Contact = bakery.Target }))

	// Each receivable of last year as label, event and marks: listed here, event
	// named on the document. Those of this year as label, workspace, event and
	// the receivable they were created from.
	offered := func(workspace string) (from string, sponsors, others []string) {
		t.Helper()
		v, err := f.request(t.Context(), a.sponsorRenewals, "/api/events/renewals?event="+workspace, nil)
		if err != nil {
			t.Fatal(err)
		}
		out := v.(map[string]any)
		from, _ = out["from"].(string)
		for _, r := range out["sponsors"].([]renewal) {
			line := r.Label + "|" + strings.TrimSpace(r.Event)
			if r.Named {
				line += "|named"
			}
			if r.Here {
				line += "|here"
			}
			sponsors = append(sponsors, line)
			if r.Label == "Board" && (r.Contact != bakery.Target || r.ContactLabel != "Synthetic bakery" || r.ClaimType != "invoice" || r.Amount != 10000 ||
				len(r.Lines) != 1 || r.Lines[0].Description != "Board at the station" || !r.General) {
				t.Errorf("the receivable lost what a new one starts from: %+v", r)
			}
			// Paid in two parts, or not at all: a letter thanks for what came in.
			if got, want := [2]any{r.Date, r.Paid}, map[string][2]any{"Paid for the fair": {"2393-03-01", int64(3000)}, "Board": {"2393-02-01", int64(0)}}[r.Label]; want[0] != nil && got != want {
				t.Errorf("%s is dated and paid %v, not %v", r.Label, got, want)
			}
		}
		for _, r := range out["others"].([]renewal) {
			if r.Date != "" || r.Paid != 0 {
				t.Errorf("a receivable of this year came with its date and payments: %+v", r)
			}
			others = append(others, strings.TrimSuffix(r.Label+"|"+r.Space+"|"+r.Event+"|"+r.Renews, "|"))
		}
		slices.Sort(sponsors)
		return from, sponsors, others
	}
	for _, c := range []struct {
		workspace, from  string
		sponsors, others []string
	}{
		{ledger(later), "Sponsor year one", []string{"Banner|Synthetic harbour fair", "Board||here", "Elsewhere|Synthetic other fair",
			"Named for the fair|synthetic  HARBOUR fair|named|here", "Paid for the fair|" + paidFor + "|here"}, []string{"Banner again|Synthetic harbour fair|Synthetic harbour fair"}},
		{harbourNow, "Synthetic harbour fair", []string{"Banner|Synthetic harbour fair|here", "Board|", "Elsewhere|Synthetic other fair",
			"Named for the fair|synthetic  HARBOUR fair|named|here", "Paid for the fair|" + paidFor + "|here"}, []string{"Board again|General cashbook|Synthetic harbour fair|synthetic/board"}},
		// An event without one last year is offered nothing.
		{fair("Synthetic new fair", later, "2394-08-01"), "", nil, nil},
	} {
		if from, sponsors, others := offered(c.workspace); from != c.from || !slices.Equal(sponsors, c.sponsors) || !slices.Equal(others, c.others) {
			t.Errorf("%s offers %q %q, others %q", c.workspace, from, sponsors, others)
		}
	}
	// An account that only reads is not offered them, even for an event it may open.
	reader := "renewal-reader-" + uuid()[:8]
	f.value("INSERT INTO users(name,password,role) VALUES($1,'unused','Read') RETURNING name", reader)
	f.value("INSERT INTO grants_event(username,event) VALUES($1,$2) RETURNING username", reader, harbourNow)
	f.cookie = secret()
	f.value("INSERT INTO sessions(token,username,expires) VALUES($1,$2,now()+interval '1 hour') RETURNING username", hash(f.cookie), reader)
	if _, err := f.request(t.Context(), a.sponsorRenewals, "/api/events/renewals?event="+harbourNow, nil); err == nil || !strings.Contains(err.Error(), "keep the books") {
		t.Errorf("an account that only reads was offered the sponsors: %v", err)
	}
}
