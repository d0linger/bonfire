package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"strconv"
	"strings"
	"testing"
)

// Search finds across workspaces only what those workspaces show the account:
// an Admin finds every workspace's bookings, a Read account only those of the
// workspaces granted to it. A birth date, a donation original and an erased
// contact's name are never found.
func TestSearchAcrossWorkspaces(t *testing.T) {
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
	const day = "2333-04-12"
	y := call(a.years, "/api/years", fiscalYear{Name: "Search year", Starts: "2333-04-01", Ends: "2333-04-30"}).(fiscalYear)
	ledger := f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", y.ID)
	granted := call(a.events, "/api/events", event{Name: "Granted fair", Year: y.ID, Starts: day, Ends: day}).(event).ID
	other := call(a.events, "/api/events", event{Name: "Other fair", Year: y.ID, Starts: day, Ends: day}).(event).ID
	mark := "Lanternsearch" + uuid()[:6]
	post := func(workspace string, ops ...op) {
		t.Helper()
		call(a.syncEvent, "/api/online?event="+workspace, request{Ops: ops})
	}
	// Contacts are kept in the general cashbook; a fair's bookings name them.
	hidden, shown, gone := uuid(), uuid(), uuid()
	post(ledger, op{ID: uuid(), Target: hidden, Kind: "contact",
		Data: data{Label: mark + " Hidden Ltd", Date: day, Address: "Lantern Lane 1", Fields: map[string]string{"birth": "1903-04-05"}}})
	post(ledger, op{ID: uuid(), Target: shown, Kind: "contact", Data: data{Label: mark + " Shown Ltd", Date: day}})
	post(ledger, op{ID: uuid(), Target: gone, Kind: "contact", Data: data{Label: "Erasable " + mark, Date: day}})
	income := func(label, reference, contact string) op {
		return op{ID: uuid(), Target: uuid(), Kind: "income",
			Data: data{Label: label, Date: day, Amount: amount(1250), Method: "Bar", Reference: reference, Contact: contact}}
	}
	post(ledger, income(mark+" rent", "", ""))
	post(granted, income(mark+" tickets", "R-77", shown))
	post(other, income(mark+" supplies", "", hidden),
		op{ID: uuid(), Target: uuid(), Kind: "sponsorship", Data: data{Label: mark + " banner", Date: day, Amount: amount(5000)}},
		op{ID: uuid(), Target: uuid(), Kind: "outlay", Data: data{Label: mark + " advance", Date: day, Amount: amount(800), Method: "Bar"}})
	// Issued originals by number: an invoice, one whose text names a donation,
	// a donation confirmation, a donation receipt whose snapshot spells the
	// key as Go writes it, one whose snapshot is no JSON, one holding an
	// escaped NUL that jsonb refuses, one that is a JSON list, and profiles
	// Go reads in ways a plain key lookup would not: another case, a number
	// before a second key, a donation under one of two keys, a list.
	numbers := map[string]int64{"search-invoice": 98761, "search-donation": 98762, "search-dinner": 98763, "search-receipt": 98764, "search-broken": 98765, "search-nul": 98766, "search-list": 98767,
		"search-upper": 98768, "search-typed": 98769, "search-twice": 98770, "search-nested": 98771}
	originals := []struct{ id, note string }{
		{"search-invoice", `{"profile":"invoice_a4"}`},
		{"search-donation", `{"profile":"donation_confirmation_a4"}`},
		{"search-dinner", `{"profile":"invoice_a4","title":"Donation dinner"}`},
		{"search-receipt", `{"Profile":"donation_lfk_a6"}`},
		{"search-broken", `not json`},
		{"search-nul", `{"profile":"invoice_a4","title":"Dinner\u0000"}`},
		{"search-list", `["invoice_a4"]`},
		{"search-upper", `{"PROFILE":"donation_lfk_a6"}`},
		{"search-typed", `{"profile":5,"profile":"invoice_a4"}`},
		{"search-twice", `{"Profile":"invoice_a4","profile":"donation_lfk_a6"}`},
		{"search-nested", `{"profile":["donation_lfk_a6"]}`},
	}
	for _, o := range originals {
		if _, err := f.owner.Exec(t.Context(), `INSERT INTO entries(event,id,revision,device,kind,data)
			SELECT $1,$2,1,NULL,'original',jsonb_build_object('Number',$3::bigint,'Label','Synthetic original','Date',$4::text,'Note',$5::text)`,
			granted, o.id, numbers[o.id], day, o.note); err != nil {
			t.Fatal(err)
		}
	}

	search := func(cookie, query string) ([]searchHit, error) {
		t.Helper()
		raw, err := json.Marshal(searchQuery{Query: query})
		if err != nil {
			t.Fatal(err)
		}
		r := httptest.NewRequestWithContext(t.Context(), "POST", "/api/search", bytes.NewReader(raw))
		r.AddCookie(&http.Cookie{Name: "bonfire_session", Value: cookie})
		v, err := a.search(t.Context(), httptest.NewRecorder(), r)
		if err != nil {
			return nil, err
		}
		return v.(map[string]any)["hits"].([]searchHit), nil
	}
	labels := func(hits []searchHit) []string {
		var out []string
		for _, h := range hits {
			out = append(out, h.Kind+":"+strings.TrimPrefix(h.Label, mark+" ")+"@"+h.EventName)
		}
		slices.Sort(out)
		return out
	}
	want := func(cookie, query string, expected ...string) {
		t.Helper()
		hits, err := search(cookie, query)
		if err != nil {
			t.Fatal(query, err)
		}
		slices.Sort(expected)
		if got := labels(hits); !slices.Equal(got, expected) {
			t.Fatalf("%q: want %v, got %v", query, expected, got)
		}
	}

	// The Admin finds every workspace, with its fiscal year; a contact names
	// the general cashbook, where it is kept.
	cashbook := f.value("SELECT name FROM events WHERE id=$1", ledger)
	want(f.cookie, strings.ToLower(mark), "booking:rent@"+cashbook,
		"booking:tickets@Granted fair", "booking:supplies@Other fair", "booking:banner@Other fair", "booking:advance@Other fair",
		"contact:Hidden Ltd@"+cashbook, "contact:Shown Ltd@"+cashbook, "contact:Erasable "+mark+"@"+cashbook)
	hits, _ := search(f.cookie, mark+" tickets")
	if len(hits) != 1 || hits[0].Year != y.ID || hits[0].YearName != "Search year" || hits[0].Event != granted || *hits[0].Amount != 1250 || hits[0].Type != "income" {
		t.Fatalf("the hit does not name its workspace and year: %+v", hits)
	}
	// A bare number finds a reference or an original exactly, and no donation original.
	want(f.cookie, "98761", "original:Synthetic original@Granted fair")
	want(f.cookie, "98762")
	want(f.cookie, "98763", "original:Synthetic original@Granted fair")
	want(f.cookie, "98764")
	want(f.cookie, "98765")
	want(f.cookie, "98766")
	want(f.cookie, "98767")
	want(f.cookie, "9876")
	// Search never shows an original whose details are withheld from an
	// account without donor access.
	for _, o := range originals {
		v := data{Note: o.note}
		projectData(&v, "original", device{Role: "Admin"})
		if v.Note != o.note {
			want(f.cookie, strconv.FormatInt(numbers[o.id], 10))
		}
	}
	// A birth date is not searched, nor is an address by a Read account that cannot see the contact.
	want(f.cookie, "1903-04-05")
	want(f.cookie, "Lantern Lane", "contact:Hidden Ltd@"+cashbook)

	// A Read account granted one fair finds only that fair's bookings and the
	// contacts they name, in that fair.
	reader := "search-reader-" + uuid()[:8]
	f.value("INSERT INTO users(name,password,role) VALUES($1,'unused','Read') RETURNING name", reader)
	f.value("INSERT INTO grants_event(username,event) VALUES($1,$2) RETURNING username", reader, granted)
	token := secret()
	f.value("INSERT INTO sessions(token,username,expires) VALUES($1,$2,now()+interval '1 hour') RETURNING username", hash(token), reader)
	want(token, mark, "booking:tickets@Granted fair", "contact:Shown Ltd@Granted fair")
	want(token, "R-77", "booking:tickets@Granted fair")
	want(token, "Lantern Lane")
	want(token, "98761", "original:Synthetic original@Granted fair")

	// An erased contact is not found by its former name.
	want(f.cookie, "Erasable "+mark, "contact:Erasable "+mark+"@"+cashbook)
	if _, err := f.owner.Exec(t.Context(), "SELECT erase_contact($1)", gone); err != nil {
		t.Fatal(err)
	}
	want(f.cookie, "Erasable "+mark)

	// Too short or too long a query is refused; a single digit is a number.
	for _, query := range []string{"", " ", "a", strings.Repeat("x", 101)} {
		if _, err := search(f.cookie, query); err == nil {
			t.Fatalf("%q was searched", query)
		}
	}
	if _, err := search(f.cookie, "7"); err != nil {
		t.Fatal(err)
	}
	// Without a session nothing is searched.
	if _, err := search("", mark); err == nil {
		t.Fatal("a request without a session was searched")
	}
}
