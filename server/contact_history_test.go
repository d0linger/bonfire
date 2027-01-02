package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
)

// The contacts page gets each contact's bookings from every year and event the account may open:
// with what settles them, which may name no contact itself, and with nothing the page does not show.
func TestContactHistory(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	const path = "/api/contacts/history"
	// Other tests check how these are saved; here they only have to be there.
	save := func(fn endpoint, path string, body any) any {
		t.Helper()
		out, err := f.request(t.Context(), fn, path, body)
		if err != nil {
			t.Fatal(err)
		}
		return out
	}
	year := save(a.years, "/api/years", fiscalYear{Name: "Synthetic contacts", Starts: "2346-01-01", Ends: "2346-12-31"}).(fiscalYear)
	ledger := f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", year.ID)
	fete := save(a.events, "/api/events", event{Name: "Synthetic fete", Starts: "2346-06-01", Ends: "2346-06-02", Year: year.ID}).(event).ID
	hidden := save(a.events, "/api/events", event{Name: "Synthetic secret", Starts: "2346-07-01", Ends: "2346-07-02", Year: year.ID}).(event).ID
	enter := func(space, kind string, v data) string {
		t.Helper()
		target := uuid()
		if v.Label == "" {
			v.Label = "Synthetic " + kind
		}
		if v.Date == "" {
			v.Date = "2346-06-01"
		}
		save(a.syncEvent, "/api/online?event="+space, request{Ops: []op{{ID: uuid(), Target: target, Kind: kind, Data: v}}})
		return target
	}
	// All tests share the directory, in which no two contacts have the same name.
	contact := func(name string) string {
		return enter(ledger, "contact", data{Label: name, Fields: map[string]string{"iban": "AT611904300234573201"}})
	}
	sponsor, donor, supplier := contact("History Sponsor"), contact("History Donor"), contact("History  Supplier")
	moved := func(cents int64, more data) data {
		more.Amount, more.Method = amount(cents), "Überweisung"
		return more
	}
	claim := enter(fete, "sponsorship", data{Amount: amount(40000), Contact: sponsor, Fields: map[string]string{"claimType": "invoice"}})
	paid := enter(fete, "payment", moved(15000, data{Reference: claim}))
	bill := enter(ledger, "bill", data{Amount: amount(80000), Contact: supplier, Note: "Synthetic remark", Fields: map[string]string{"iban": "AT611904300234573201", "due": "2346-07-01"}})
	part := enter(ledger, "expense", moved(12000, data{Fields: map[string]string{"bill": bill}}))
	typed := enter(ledger, "expense", moved(700, data{Fields: map[string]string{"issuer": "history supplier "}}))
	gift := enter(hidden, "donation", moved(5000, data{Contact: donor}))
	called := enter(hidden, "income", moved(600, data{Label: "Spende History", Contact: donor}))
	unseen := enter(hidden, "sponsorship", data{Amount: amount(90000), Contact: sponsor})
	enter(ledger, "expense", moved(300, data{Fields: map[string]string{"issuer": "History stranger"}}))
	enter(ledger, "income", moved(400, data{}))
	advance := enter(ledger, "outlay", data{Amount: amount(2500), Contact: donor, Method: "Privat"})
	repaid := enter(ledger, "reimbursement", moved(1000, data{Reference: advance}))
	save(a.saveEventBookings, "/api/events/bookings", eventBookingChange{Request: uuid(), Ledger: ledger, Event: fete, Reason: "Synthetic assignment",
		Entries: []eventBookingTarget{{ID: typed, SourceRevision: 1}}})

	type answer struct{ Spaces []contactSpace }
	ask := func(header func(*http.Request)) (answer, string) {
		t.Helper()
		r := httptest.NewRequest("GET", path, nil)
		header(r)
		out, err := a.contactHistory(t.Context(), httptest.NewRecorder(), r)
		if err != nil {
			t.Fatal(err)
		}
		raw, err := json.Marshal(out)
		if err != nil {
			t.Fatal(err)
		}
		var got answer
		if err = json.Unmarshal(raw, &got); err != nil {
			t.Fatal(err)
		}
		return got, string(raw)
	}
	bookkeeper := func(r *http.Request) { r.AddCookie(&http.Cookie{Name: "bonfire_session", Value: f.cookie}) }
	// Other tests of the same database have their own years: only this one's count.
	names := map[string]string{claim: "claim", paid: "paid", bill: "bill", part: "part", typed: "typed", gift: "gift", called: "called", unseen: "unseen", advance: "advance", repaid: "repaid"}
	listed := func(got answer) map[string][]string {
		out := map[string][]string{}
		for _, s := range got.Spaces {
			if s.Year != year.ID {
				continue
			}
			for _, e := range s.Entries {
				name := names[e.ID]
				if name == "" {
					name = "unknown " + e.Kind
				}
				out[s.Name] = append(out[s.Name], name+strings.Repeat(" at "+e.Event, min(1, len(e.Event))))
			}
			slices.Sort(out[s.Name])
		}
		return out
	}
	got, raw := ask(bookkeeper)
	cashbook := f.value("SELECT name FROM events WHERE id=$1", ledger)
	if all := fmt.Sprint(listed(got)); all != fmt.Sprint(map[string][]string{
		cashbook: {"advance", "bill", "part", "repaid", "typed at Synthetic fete"}, "Synthetic fete": {"claim", "paid"}, "Synthetic secret": {"called", "gift", "unseen"},
	}) {
		t.Fatalf("a bookkeeper's contacts: %s", all)
	}
	for _, withheld := range []string{"AT611904300234573201", "Synthetic remark"} {
		if strings.Contains(raw, withheld) {
			t.Fatalf("the answer holds %q", withheld)
		}
	}
	for _, s := range got.Spaces {
		if s.ID == fete && (s.General || s.Closed || s.YearName != "Synthetic contacts") {
			t.Fatalf("the event: %+v", s)
		}
	}

	// Whose a booking is, and whether that is the donor assigned to it later.
	entry := func(got answer, id string) (v data, assigned bool) {
		t.Helper()
		for _, s := range got.Spaces {
			for _, e := range s.Entries {
				if e.ID == id {
					if err := json.Unmarshal(e.Data, &v); err != nil {
						t.Fatal(err)
					}
					return v, e.Donor
				}
			}
		}
		t.Fatalf("%s is missing", names[id])
		return
	}
	if v, assigned := entry(got, claim); v.Fields["claimType"] != "invoice" || v.Amount == nil || *v.Amount != 40000 || assigned {
		t.Fatalf("the outgoing invoice: %+v %v", v, assigned)
	}

	// Who gave a donation of a closed event, or an income called one, as assigned in the cashbook later, takes donor access.
	f.value("UPDATE events SET closed=true WHERE id=$1 RETURNING name", hidden)
	for _, given := range []string{gift, called} {
		f.value("INSERT INTO entries(event,id,revision,device,kind,data) SELECT $1,$2,1,min(id::text)::uuid,'donor-link',$3 FROM devices WHERE event=$1 RETURNING id", ledger, donorLinkKey(hidden, given),
			data{Label: "Donor assignment", Date: "2346-07-01", Reference: given, Contact: supplier, Fields: map[string]string{"workspace": hidden, "revision": "1"}})
		got, _ = ask(bookkeeper)
		if v, assigned := entry(got, given); v.Contact != donor || assigned {
			t.Fatalf("%s without donor access: %s %v", names[given], v.Contact, assigned)
		}
		got, _ = ask(func(r *http.Request) { bookkeeper(r); r.Header.Set("X-Bonfire-Donor", "true") })
		if v, assigned := entry(got, given); v.Contact != supplier || !assigned {
			t.Fatalf("%s with donor access: %s %v", names[given], v.Contact, assigned)
		}
	}

	// A Read account gets the workspaces it may open, and no name of another one.
	reader, session := "synthetic-contacts-2346", secret()
	f.value("INSERT INTO users(name,password,role) VALUES($1,'unused','Read') RETURNING name", reader)
	f.value("INSERT INTO sessions(token,username,expires) VALUES($1,$2,now()+interval '1 hour') RETURNING username", hash(session), reader)
	asReader := func(r *http.Request) { r.AddCookie(&http.Cookie{Name: "bonfire_session", Value: session}) }
	if got, _ = ask(asReader); len(got.Spaces) != 0 {
		t.Fatalf("a Read account without a workspace: %v", listed(got))
	}
	f.value("INSERT INTO grants_event(event,username) VALUES($1,$2) RETURNING username", ledger, reader)
	got, _ = ask(asReader)
	if all := fmt.Sprint(listed(got)); all != fmt.Sprint(map[string][]string{cashbook: {"advance", "bill", "part", "repaid", "typed"}}) {
		t.Fatalf("a Read account's contacts: %s", all)
	}
	r := httptest.NewRequest("GET", path, nil)
	asReader(r)
	r.Header.Set("X-Bonfire-Donor", "true")
	if _, err := a.contactHistory(t.Context(), httptest.NewRecorder(), r); err == nil || !strings.Contains(err.Error(), "reporting data") {
		t.Fatalf("a Read account with donor access: %v", err)
	}
}
