package main

import (
	"bytes"
	"encoding/json"
	"maps"
	"net/http"
	"net/http/httptest"
	"os"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
)

// The journal in the browser follows the same table (tests/booking-search.test.mjs).
func TestSearchWords(t *testing.T) {
	raw, err := os.ReadFile("../tests/search-vectors.json")
	if err != nil {
		t.Fatal(err)
	}
	var table struct {
		Bookings map[string]searchBooking
		Queries  []struct {
			Query string
			Finds map[string][]string
		}
	}
	if err = json.Unmarshal(raw, &table); err != nil {
		t.Fatal(err)
	}
	if len(table.Bookings) < 4 || len(table.Queries) < 50 {
		t.Fatalf("the table holds %d bookings and %d queries", len(table.Bookings), len(table.Queries))
	}
	for _, q := range table.Queries {
		got := map[string][]string{}
		for name, b := range table.Bookings {
			if found, ok := b.find(searchWords(q.Query)); ok {
				got[name] = []string{}
				for _, f := range found {
					got[name] = append(got[name], f.Field)
				}
			}
		}
		if !maps.EqualFunc(got, q.Finds, slices.Equal) {
			t.Errorf("%q: want %v, got %v", q.Query, q.Finds, got)
		}
	}
}

// A long note is cut to the part a word was found in.
func TestSearchExcerpt(t *testing.T) {
	note := strings.Repeat("Ämter und Wege. ", 40) + "Zelt gemietet. " + strings.Repeat("Öfen und Bänke. ", 40)
	found, ok := searchBooking{Note: note}.find(searchWords("zelt"))
	if !ok || len(found) != 1 || !strings.Contains(found[0].Text, "Zelt gemietet") || utf8.RuneCountInString(found[0].Text) > 124 ||
		!strings.HasPrefix(found[0].Text, "… ") || !strings.HasSuffix(found[0].Text, " …") {
		t.Fatalf("%v, %+v", ok, found)
	}
	// A number is shown where it stands, not where a longer one holds it.
	note = "Rechnung 157. " + strings.Repeat("Öfen und Bänke. ", 20) + "Beleg 57. " + note
	if found, ok = (searchBooking{Note: note}).find(searchWords("57")); !ok || len(found) != 1 || !strings.Contains(found[0].Text, "Beleg 57.") {
		t.Fatalf("%v, %+v", ok, found)
	}
	for _, at := range []int{0, 5, utf8.RuneCountInString(note) - 1} {
		if got := utf8.RuneCountInString(excerpt(note, at)); got < 110 || got > 124 {
			t.Errorf("the excerpt at %d has %d characters", at, got)
		}
	}
	if got := excerpt("Kurz", 2); got != "Kurz" {
		t.Error(got)
	}
}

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
	// Letters only: a digit of its own in a name is a number the search finds.
	mark := "Lanternsearch" + strings.Map(func(r rune) rune { return 'g' + r%16 }, uuid()[:6])
	post := func(workspace string, ops ...op) {
		t.Helper()
		call(a.syncEvent, "/api/online?event="+workspace, request{Ops: ops})
	}
	// Contacts are kept in the general cashbook; a fair's bookings name them.
	hidden, shown, gone := uuid(), uuid(), uuid()
	post(ledger, op{ID: uuid(), Target: hidden, Kind: "contact",
		Data: data{Label: mark + " Hidden Ltd", Date: day, Category: "Lamplighters", Address: "Lantern Lane 17, ΟΔΟΣ", Note: "Wickmaker", Fields: map[string]string{"birth": "1903-04-05"}}})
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

	// Each word is looked for on its own: in any order, as an amount or as a
	// date in both notations. A hit names the field its line does not show.
	want(f.cookie, mark+" 12,50 tickets", "booking:tickets@Granted fair")
	want(f.cookie, "12.4.2333 "+mark+" rent", "booking:rent@"+cashbook)
	want(f.cookie, "2333-04-12 rent "+mark, "booking:rent@"+cashbook)
	want(f.cookie, mark+" >12,50", "booking:banner@Other fair")
	want(f.cookie, mark+" <12", "booking:advance@Other fair")
	want(f.cookie, "Lane Hidden", "contact:Hidden Ltd@"+cashbook)
	want(f.cookie, "οδος Hidden", "contact:Hidden Ltd@"+cashbook)
	// A contact's numbers are whole ones too. Its date and its note, which
	// show nowhere, are not searched.
	want(f.cookie, "Lantern Lane 17", "contact:Hidden Ltd@"+cashbook)
	want(f.cookie, "Lantern Lane 1")
	want(f.cookie, "Hidden Lane "+day)
	want(f.cookie, mark+" wickmaker")
	// What a hit says of a contact, its workspace shows a Read account as well.
	seen := data{Label: "Name", Category: "Group", Address: "Address"}
	if projectData(&seen, "contact", device{Role: "Read"}); seen.Label+seen.Category+seen.Address != "NameGroupAddress" {
		t.Fatalf("a Read account sees %v of a contact", seen)
	}
	where := func(cookie, query string) []searchFound {
		t.Helper()
		hits, err := search(cookie, query)
		if err != nil || len(hits) != 1 {
			t.Fatalf("%q: %v, %v", query, hits, err)
		}
		return hits[0].Found
	}
	if got := where(f.cookie, "Shown tickets"); len(got) != 1 || got[0] != (searchFound{"Contact", mark + " Shown Ltd"}) {
		t.Fatalf("the hit names %v", got)
	}
	if got := where(token, "r-77 tickets"); len(got) != 1 || got[0] != (searchFound{"Reference", "R-77"}) {
		t.Fatalf("the hit names %v", got)
	}
	if got := where(f.cookie, "Lane Hidden"); len(got) != 1 || got[0] != (searchFound{"Address", "Lantern Lane 17, ΟΔΟΣ"}) {
		t.Fatalf("the hit names %v", got)
	}
	if got := where(f.cookie, mark+" lamplighters"); len(got) != 1 || got[0] != (searchFound{"Group", "Lamplighters"}) {
		t.Fatalf("the hit names %v", got)
	}
	// A payment is found by the sponsor of the receivable it pays and by that
	// receivable's text; an import by neither the key of its source nor the
	// remark the import writes. Of a number, the exact receipt comes first.
	claim, sum := uuid(), int64(777700)
	source := "source:" + digestHex([]byte("invented source"))
	paid := op{ID: uuid(), Target: uuid(), Kind: "payment", Data: data{Label: "Incoming transfer", Date: day, Amount: &sum, Reference: claim}}
	post(ledger, op{ID: uuid(), Target: claim, Kind: "sponsorship", Data: data{Label: "Tent " + mark, Date: day, Amount: &sum, Contact: shown}}, paid)
	for i, d := range []data{
		{Label: "Imported " + mark, Reference: source, Note: "Remark " + mark, Fields: map[string]string{"receipt": "9001"}},
		{Label: "Till " + mark + " 9001"},
	} {
		d.Date, d.Amount = day, amount(4321)
		id := uuid()
		if i == 0 {
			id = "import:" + source[len("source:"):] + ":1"
		}
		if _, err := f.owner.Exec(t.Context(), "INSERT INTO entries(event,id,revision,device,kind,data) SELECT $1,$2,1,min(id::text)::uuid,'income',$3 FROM devices WHERE event=$1", ledger, id, d); err != nil {
			t.Fatal(err)
		}
	}
	want(f.cookie, "Shown 7.777,00 transfer", "booking:Incoming transfer@"+cashbook)
	if got := where(f.cookie, "tent transfer"); len(got) != 1 || got[0] != (searchFound{"Reference", "Tent " + mark}) {
		t.Fatalf("the hit names %v", got)
	}
	want(f.cookie, "Remark "+mark)
	want(f.cookie, source)
	hits, _ = search(f.cookie, "9001")
	if got := labels(hits[:1]); len(hits) != 2 || got[0] != "booking:Imported "+mark+"@"+cashbook {
		t.Fatalf("the receipt number does not come first: %+v", hits)
	}
	// Who a donation was assigned to for the tax report is reporting data.
	donation := op{ID: uuid(), Target: uuid(), Kind: "donation", Data: data{Label: "Collection " + mark, Date: day, Amount: amount(3000), Method: "Bar"}}
	post(ledger, donation)
	if _, err := f.owner.Exec(t.Context(), "INSERT INTO entries(event,id,revision,device,kind,data) SELECT $1,$2,1,min(id::text)::uuid,'donor-link',$3 FROM devices WHERE event=$1",
		ledger, "donor-link:"+uuid(), data{Label: "Donor assignment", Date: day, Reference: donation.Target, Contact: shown}); err != nil {
		t.Fatal(err)
	}
	want(f.cookie, "Collection "+mark, "booking:Collection "+mark+"@"+cashbook)
	want(f.cookie, "Collection "+mark+" Shown")

	// Many years of bookings are searched within a moment, also right after an
	// import into a young installation: the database knows a handful of bookings
	// and has counted nothing else. They are written without the
	// change record of each row, which would take most of the test's time, and
	// go again: the tests that follow compare the whole database step by step.
	quietly := func(query string, args ...any) {
		t.Helper()
		if err := pgx.BeginFunc(t.Context(), f.owner, func(tx pgx.Tx) error {
			if _, err := tx.Exec(t.Context(), "SET LOCAL session_replication_role=replica"); err != nil {
				return err
			}
			_, err := tx.Exec(t.Context(), query, args...)
			return err
		}); err != nil {
			t.Fatal(err)
		}
	}
	quietly(`INSERT INTO entries(event,id,revision,device,kind,data)
		SELECT $1,'search-load-'||n,1,NULL,'expense',jsonb_build_object('Label','Load booking '||n,'Date',$2::text,'Amount',100000+n,
			'Category','Synthetic','Note','A synthetic note for booking '||n,'Fields',jsonb_build_object('issuer','Issuer '||n%97))
		FROM generate_series(1,5000) n`, other, day)
	for _, uncounted := range []string{
		`SELECT pg_clear_attribute_stats('public',c.relname,a.attname,false) FROM pg_class c JOIN pg_attribute a ON a.attrelid=c.oid
			WHERE c.oid IN ('entries'::regclass,'event_records'::regclass,'directory'::regclass,'fiscal_years'::regclass) AND a.attnum>0 AND NOT a.attisdropped`,
		"SELECT pg_clear_relation_stats('public',t) FROM unnest('{event_records,directory,fiscal_years}'::text[]) t",
		"SELECT pg_restore_relation_stats('schemaname','public','relname','entries','relpages',1,'reltuples',22::real)",
	} {
		if _, err := f.owner.Exec(t.Context(), uncounted); err != nil {
			t.Fatal(err)
		}
	}
	began := time.Now()
	want(f.cookie, "1.049,99 load 12.4. issuer", "booking:Load booking 4999@Other fair")
	took := time.Since(began)
	quietly("DELETE FROM entries WHERE event=$1 AND id LIKE 'search-load-%'", other)
	t.Logf("a search over 5000 more bookings took %v", took)
	if took > 5*time.Second {
		t.Fatal("the search compares every booking with every other")
	}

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
