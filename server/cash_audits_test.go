package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"
)

func auditRow(id, kind, day string, cents int64, more ...func(*row)) row {
	r := row{ID: id, Kind: kind, Revision: 1, Data: data{Label: "Synthetic " + id, Date: day, Amount: &cents}}
	for _, change := range more {
		change(&r)
	}
	return r
}

// The audited books are the movements up to a day with the receipts that document them, numbered
// as the journal numbers them, and compared by what was entered and not by their numbers.
func TestBooksUntil(t *testing.T) {
	of := func(booking string) func(*row) {
		return func(r *row) { r.Data.Reference, r.Data.Amount = booking, nil }
	}
	entries := []row{
		auditRow("late", "expense", "2026-02-02", 900),
		auditRow("b", "expense", "2026-01-05", 700, func(r *row) { r.Data.PostingOrder, r.Data.Fields = 2, map[string]string{"bill": "bill"} }),
		auditRow("a", "income", "2026-01-05", 1000, func(r *row) { r.Data.PostingOrder = 3 }),
		auditRow("paid", "payment", "2026-01-06", 400, func(r *row) { r.Data.Reference = "sponsor" }),
		auditRow("moved", "transfer", "2026-01-07", 50),
		auditRow("start", "opening", "2026-01-01", 5000),
		auditRow("bill", "bill", "2026-01-02", 700),
		auditRow("sponsor", "sponsorship", "2026-01-03", 400),
		auditRow("wallet-link:1", "wallet-link", "2026-01-04", 10),
		auditRow("on-bill", "attachment", "2026-01-02", 0, of("bill")),
		auditRow("on-sponsor", "attachment", "2026-01-03", 0, of("sponsor")),
		auditRow("on-a", "attachment", "2026-01-05", 0, of("a")),
	}
	books := booksUntil(entries, "2026-01-31")
	var listed []string
	for _, b := range books {
		listed = append(listed, fmt.Sprintf("%d %s %v", b.Number, b.ID, b.Receipts))
	}
	if got := strings.Join(listed, ", "); got != "1 start map[], 4 b map[on-bill:1], 5 a map[on-a:1], 6 paid map[on-sponsor:1], 7 moved map[]" {
		t.Fatalf("the audited books: %s", got)
	}
	if n, in, out := totals(books); n != 3 || in != 1400 || out != 700 {
		t.Fatalf("their figures: %d %d %d", n, in, out)
	}
	if got := changedSince(books, numberedBooks(entries), "2026-01-31"); len(got) != 0 {
		t.Fatalf("the same books, one booking after them: %+v", got)
	}

	// An earlier booking moves every number on; that alone is no change. One whose date left the
	// audited days is still in the cashbook, one that got there is new to the audit.
	current := append([]row{auditRow("new", "expense", "2026-01-01", 100, func(r *row) { r.Data.PostingOrder = -1 })}, entries...)
	for i := range current {
		switch current[i].ID {
		case "a":
			current[i].Revision, current[i].Data.Amount = 2, amount(1500)
		case "on-bill":
			current[i].Revision = 2
		case "paid":
			current[i].Revision, current[i].Data.Date = 2, "2026-02-03"
		case "late":
			current[i].Revision, current[i].Data.Date = 2, "2026-01-30"
		}
	}
	current = slices.DeleteFunc(current, func(r row) bool { return r.ID == "moved" })
	var told []string
	for _, c := range changedSince(books, numberedBooks(current), "2026-01-31") {
		told = append(told, fmt.Sprintf("%s %t %t", c.ID, c.Was != nil, c.Now != nil))
	}
	if got := strings.Join(told, ", "); got != "b true true, a true true, paid true true, moved true false, new false true, late false true" {
		t.Fatalf("what changed: %s", got)
	}
}

// Audited books began with the opening balance entered, as it was known on their last day, or with
// that of the documented accounts where the cashbook is kept as a total. Two that contradict each
// other are none.
func TestOpeningOfAuditedBooks(t *testing.T) {
	opened := func(id, day string, cents int64, account string) row {
		return auditRow(id, "opening", day, cents, func(r *row) { r.Data.Account = account })
	}
	told := func(cents *int64, err error) string {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
		if cents == nil {
			return "none"
		}
		return fmt.Sprint(*cents)
	}
	start, dues := opened("start", "2026-01-01", 500, ""), auditRow("dues", "income", "2026-01-02", 100)
	for what, c := range map[string]struct {
		accounts bool
		entries  []row
		want     string
	}{
		"nothing entered":                {false, []row{dues}, "none"},
		"one entered":                    {false, []row{dues, start}, "500"},
		"one of a later period":          {false, []row{dues, opened("later", "2026-02-01", 600, "")}, "none"},
		"another that repeats the books": {false, []row{start, dues, opened("again", "2026-01-10", 600, "")}, "500"},
		"another that differs":           {false, []row{start, dues, opened("again", "2026-01-10", 601, "")}, "none"},
		"two of one day":                 {false, []row{start, opened("again", "2026-01-01", 500, "")}, "none"},
		"one per account":                {true, []row{opened("a", "2026-01-01", 500, "till"), opened("b", "2026-01-01", 300, "bank")}, "800"},
		"two of one account":             {true, []row{opened("a", "2026-01-01", 500, "till"), opened("b", "2026-01-01", 300, "till")}, "none"},
	} {
		if got := told(openingUntil(t.Context(), nil, "", "", c.accounts, c.entries, "2026-01-31")); got != c.want {
			t.Errorf("%s: %s, want %s", what, got, c.want)
		}
	}

	f := newTxFixture(t)
	a := f.app
	call := func(fn endpoint, path string, body any) any {
		t.Helper()
		out, err := f.request(t.Context(), fn, path, body)
		if err != nil {
			t.Fatal(err)
		}
		return out
	}
	year := call(a.years, "/api/years", fiscalYear{Name: "Synthetic openings", Starts: "1997-01-01", Ends: "1997-12-31"}).(fiscalYear)
	f.event = f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", year.ID)
	call(a.manage, "/api/manage", map[string]any{"Action": "accounts", "Accounts": false})
	path := "/api/online?event=" + f.event
	enter := func(kind, day string, cents int64) {
		t.Helper()
		call(a.syncEvent, path, request{Ops: []op{{ID: uuid(), Target: uuid(), Kind: kind, Data: data{Label: "Synthetic " + kind, Date: day, Amount: amount(cents)}}}})
	}
	audited := func() string {
		t.Helper()
		state := call(a.syncEvent, path, request{}).(map[string]any)["booksState"]
		call(a.saveCashAudit, "/api/cash-audits", map[string]any{"ID": uuid(), "Event": f.event, "Day": "1998-01-05", "Auditors": []string{"Synthetic"}, "Result": "recommended",
			"Books": map[string]any{"Until": "1997-12-31", "Bookings": 1, "Income": 300}, "State": state})
		return told(call(a.syncEvent, path, request{}).(map[string]any)["cashAudits"].([]cashAudit)[0].Opening, nil)
	}
	// Another year would take the accounts over.
	t.Cleanup(func() {
		if _, err := f.owner.Exec(context.Background(), "DELETE FROM fire_account_links WHERE event=$1", f.event); err != nil {
			t.Error(err)
		}
	})
	enter("income", "1997-02-01", 300)
	got := []string{audited()}
	for name, opening := range map[string]int64{"savings": 6000, "till": 4000} {
		id := call(a.fireAccounts, "/api/fire-accounts", map[string]any{"Action": "create", "Name": "Synthetic " + name + " 1997"})
		call(a.fireAccounts, "/api/fire-accounts", map[string]any{"Action": "link", "ID": id, "Event": f.event})
		got = append(got, audited())
		call(a.fireAccounts, "/api/fire-accounts", map[string]any{"Action": "count", "Year": year.ID, "ID": id, "Opening": opening})
	}
	got = append(got, audited())
	enter("opening", "1997-01-01", 9000)
	got = append(got, audited())
	enter("opening", "1997-03-01", 9000)
	got = append(got, audited())
	// Without accounts, with accounts still to be counted, with the balances of both, with one
	// entered, with another that contradicts it.
	if !slices.Equal(got, []string{"none", "none", "none", "10000", "9000", "none"}) {
		t.Fatalf("the opening balance of six audits: %v", got)
	}
}

// A cash audit keeps the books its auditors saw, tells what was changed since and by whom, also in
// a closed year, and is refused where the figures shown are no longer those of the books.
func TestCashAudits(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	const save, remove = "/api/cash-audits", "/api/cash-audits/remove"
	// An audit looks back: a year long gone.
	const day = "1998-01-20"
	year := f.atomic(a.years, "/api/years", fiscalYear{Name: "Synthetic audits", Starts: "1998-01-01", Ends: "1998-12-31"}).(fiscalYear)
	f.event = f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", year.ID)
	f.atomic(a.manage, "/api/manage", map[string]any{"Action": "accounts", "Accounts": false})
	path := "/api/online?event=" + f.event
	shown := func(what string) any {
		t.Helper()
		out, err := f.request(t.Context(), a.syncEvent, path, request{})
		if err != nil {
			t.Fatal(err)
		}
		return out.(map[string]any)[what]
	}
	list := func() []cashAudit { return shown("cashAudits").([]cashAudit) }
	enter := func(target string, base int64, kind string, v data) string {
		t.Helper()
		if target == "" {
			target = uuid()
		}
		f.atomic(a.syncEvent, path, request{Ops: []op{{ID: uuid(), Target: target, Base: base, Kind: kind, Data: v}}})
		return target
	}
	booking := func(label, day string, cents int64) data {
		return data{Label: label, Date: day, Amount: amount(cents), Method: "Bar"}
	}
	body := func(id string, with map[string]any) map[string]any {
		out := map[string]any{
			"ID": id, "Event": f.event, "Day": "1998-01-25", "Auditors": []string{" Synthetic First ", "", "Synthetic Second"}, "Place": " Station ",
			"Compared": 2, "Asked": 2, "Settled": 1, "Result": "recommended", "Note": "",
			"Books": map[string]any{"Until": day, "Bookings": 2, "Income": 9000, "Spent": 2360}, "State": shown("booksState"),
		}
		for name, value := range with {
			if out[name] = value; value == nil {
				delete(out, name)
			}
		}
		return out
	}
	if got := list(); got == nil || len(got) != 0 {
		t.Fatalf("a cashbook without an audit: %+v", got)
	}
	books := func(until string, bookings, income, spent int64) map[string]any {
		return map[string]any{"Books": map[string]any{"Until": until, "Bookings": bookings, "Income": income, "Spent": spent}}
	}
	f.refused(422, "There are no bookings up to this day.", a.saveCashAudit, save, body(uuid(), books(day, 0, 0, 0)))

	clothes := enter("", 0, "expense", booking("Synthetic clothes", "1998-01-10", 2360))
	fair := enter("", 0, "income", booking("Synthetic fair", "1998-01-12", 9000))
	later := enter("", 0, "expense", booking("Synthetic later", "1998-01-21", 100))
	enter("receipt", 0, "attachment", data{Label: "Receipt", Date: "1998-01-10", Reference: clothes, Filename: "clothes.pdf", File: "JVBERi0xLjQK"})

	for what, c := range map[string]struct {
		code int
		text string
		with map[string]any
	}{
		"without auditors":        {422, "Enter who audited the cash.", map[string]any{"Auditors": []string{" ", ""}}},
		"with three":              {422, "Enter who audited the cash.", map[string]any{"Auditors": []string{"a", "b", "c"}}},
		"with a long name":        {422, "Enter who audited the cash.", map[string]any{"Auditors": []string{strings.Repeat("ä", 121)}}},
		"without a day":           {422, auditDay, map[string]any{"Day": "today"}},
		"in the future":           {422, auditDay, map[string]any{"Day": "2998-02-01"}},
		"before the books end":    {422, auditDay, map[string]any{"Day": "1998-01-19"}},
		"without a result":        {422, "Choose the result of the audit.", map[string]any{"Result": "fine"}},
		"remarks without any":     {422, "Enter the remarks of the auditors.", map[string]any{"Result": "remarks", "Note": " "}},
		"with a long note":        {422, "Invalid input.", map[string]any{"Note": strings.Repeat("ä", 2001)}},
		"more settled than asked": {422, "Invalid input.", map[string]any{"Settled": 3}},
		"more than there are":     {422, "Check how many bookings were compared with their receipts.", map[string]any{"Compared": 3}},
		"without its books":       {422, "Invalid input.", map[string]any{"Books": nil}},
		"a correction with books": {422, "Invalid input.", map[string]any{"Revision": 1}},
		"beyond the year":         {422, auditDay, map[string]any{"Day": "1999-01-02", "Books": map[string]any{"Until": "1999-01-01", "Bookings": 3, "Income": 9000, "Spent": 2460}}},
		"before the year":         {422, auditDay, books("1997-12-31", 0, 0, 0)},
		"until no day":            {422, auditDay, books("", 2, 9000, 2360)},
		"with another count":      {409, "The books have changed meanwhile. Check the figures again.", books(day, 3, 9000, 2360)},
		"with another income":     {409, "The books have changed meanwhile. Check the figures again.", books(day, 2, 9001, 2360)},
		"with other expenses":     {409, "The books have changed meanwhile. Check the figures again.", books(day, 2, 9000, 2361)},
		"without their state":     {409, "The books have changed meanwhile. Check the figures again.", map[string]any{"State": nil}},
		"not named":               {422, "Invalid input.", map[string]any{"ID": "audit"}},
		"a correction of none":    {409, auditStale, map[string]any{"Revision": 1, "Books": nil}},
	} {
		t.Run(what, func(t *testing.T) { f.refused(c.code, c.text, a.saveCashAudit, save, body(uuid(), c.with)) })
	}
	// Nor is a text, a receipt or an opening balance vouched for that changed since the page was loaded.
	renamed := booking("Synthetic town fair", "1998-01-12", 9000)
	renamed.Note = "named wrongly"
	for _, change := range []func(){
		func() { enter(fair, 1, "income", renamed) },
		func() {
			enter("", 0, "attachment", data{Label: "Receipt", Date: "1998-01-21", Reference: later, Filename: "later.pdf", File: "JVBERi0xLjQK"})
		},
		func() { enter("", 0, "opening", booking("Synthetic start", "1998-01-19", 100000)) },
	} {
		seen := shown("booksState")
		change()
		f.refused(409, "The books have changed meanwhile. Check the figures again.", a.saveCashAudit, save, body(uuid(), map[string]any{"State": seen}))
	}
	if got := list(); len(got) != 0 {
		t.Fatalf("a refused audit was kept: %+v", got)
	}

	id := uuid()
	once := body(id, nil)
	f.atomic(a.saveCashAudit, save, once)
	// Sent again after a lost answer it is still one audit, also where the books changed meanwhile.
	// Neither other words nor other books take its place.
	enter("", 0, "income", booking("Synthetic refund", "1998-02-02", 10))
	f.atomic(a.saveCashAudit, save, once)
	for _, other := range []map[string]any{{"Place": "elsewhere"}, {"Compared": 1}, books("1998-01-10", 1, 0, 2360), books(day, 3, 9000, 2360)} {
		other["State"] = once["State"]
		f.refused(409, auditStale, a.saveCashAudit, save, body(id, other))
	}
	// Nor does one that says the same of the books as they are by now.
	f.refused(409, auditStale, a.saveCashAudit, save, body(id, nil))
	got := list()
	if len(got) != 1 || got[0].ID != id || got[0].Revision != 1 || got[0].Day != "1998-01-25" || got[0].Until != day || got[0].Place != "Station" ||
		!slices.Equal(got[0].Auditors, []string{"Synthetic First", "Synthetic Second"}) || got[0].Compared != 2 || got[0].Asked != 2 || got[0].Settled != 1 ||
		got[0].Bookings != 2 || got[0].Income != 9000 || got[0].Spent != 2360 || *got[0].Opening != 100000 || len(got[0].Fingerprint) != 64 ||
		got[0].By != f.value("SELECT "+accountLabel+" FROM users u WHERE u.name='leitung'") || len(got[0].Changes) != 0 {
		t.Fatalf("the audit as recorded: %+v", got)
	}
	fingerprint := got[0].Fingerprint
	f.atomic(a.saveCashAudit, save, body(id, map[string]any{"Revision": 1, "Books": nil, "Settled": 2, "Result": "remarks", "Note": " Keep the slips. "}))
	f.refused(409, auditStale, a.saveCashAudit, save, body(id, map[string]any{"Revision": 1, "Books": nil}))
	f.refused(409, auditStale, a.saveCashAudit, save, body(id, nil))
	f.refused(422, auditDay, a.saveCashAudit, save, body(id, map[string]any{"Revision": 2, "Books": nil, "Day": "1998-01-19"}))
	f.refused(422, "Check how many bookings were compared with their receipts.", a.saveCashAudit, save, body(id, map[string]any{"Revision": 2, "Books": nil, "Compared": 3}))
	if got = list(); got[0].Revision != 2 || got[0].Settled != 2 || got[0].Result != "remarks" || got[0].Note != "Keep the slips." || got[0].Fingerprint != fingerprint {
		t.Fatalf("the corrected statement: %+v", got[0])
	}

	// A later booking may change; what was audited is told with what it was.
	correction := booking("Synthetic clothes", "1998-01-10", 2630)
	correction.Note = "typed wrongly"
	enter(clothes, 1, "expense", correction)
	correction = booking("Synthetic later", "1998-01-22", 200)
	correction.Note = "typed wrongly"
	enter(later, 1, "expense", correction)
	added := enter("", 0, "expense", booking("Synthetic forgotten", "1998-01-11", 50))
	enter("another", 0, "attachment", data{Label: "Receipt", Date: "1998-01-12", Reference: fair, Filename: "fair.pdf", File: "JVBERi0xLjQK"})
	changes := list()[0].Changes
	if len(changes) != 3 || changes[0].ID != clothes || changes[0].Was.Amount != 2360 || changes[0].Now.Amount != 2630 || changes[0].Was.Number != 1 ||
		changes[1].ID != fair || changes[1].Was.Revision != changes[1].Now.Revision || len(changes[1].Was.Receipts) != 0 || changes[1].Now.Receipts["another"] != 1 ||
		changes[2].ID != added || changes[2].Was != nil || changes[2].Now.Label != "Synthetic forgotten" {
		t.Fatalf("what changed since: %+v", changes)
	}
	for _, c := range changes {
		if c.By != got[0].By || c.At == nil || time.Since(*c.At) > time.Hour {
			t.Fatalf("who changed it: %+v", c)
		}
	}

	// An auditor's reading account sees the audit with its changes, and records or removes none.
	writes := []struct {
		path string
		fn   endpoint
		body any
	}{
		{save, a.saveCashAudit, body(uuid(), nil)},
		{save, a.saveCashAudit, body(id, map[string]any{"Revision": 2, "Books": nil})},
		{remove, a.removeCashAudit, map[string]any{"Event": f.event, "ID": id, "Revision": 2}},
	}
	owner, reader := f.cookie, "synthetic-auditor-1998"
	f.cookie = secret()
	f.value("INSERT INTO users(name,password,role) VALUES($1,'unused','Read') RETURNING name", reader)
	f.value("INSERT INTO sessions(token,username,expires) VALUES($1,$2,now()+interval '1 hour') RETURNING username", hash(f.cookie), reader)
	ask := func(fn endpoint, path string, body any) (any, error) {
		t.Helper()
		raw, err := json.Marshal(body)
		if err != nil {
			t.Fatal(err)
		}
		r := httptest.NewRequestWithContext(t.Context(), "POST", path, bytes.NewReader(raw))
		r.AddCookie(&http.Cookie{Name: "bonfire_session", Value: f.cookie})
		return fn(t.Context(), httptest.NewRecorder(), r)
	}
	if _, err := ask(a.syncEvent, path, request{}); err != (problem{403, "You have no access to this workspace."}) {
		t.Fatalf("without access: %v", err)
	}
	f.value("INSERT INTO grants_event(event,username) VALUES($1,$2) RETURNING username", f.event, reader)
	for _, c := range writes {
		if _, err := ask(c.fn, c.path, c.body); err != (problem{403, bookkeepOnly}) {
			t.Fatalf("%s by a reading account: %v", c.path, err)
		}
	}
	out, err := ask(a.syncEvent, path, request{})
	if err != nil {
		t.Fatal(err)
	}
	if seen := out.(map[string]any)["cashAudits"].([]cashAudit); len(seen) != 1 || len(seen[0].Changes) != 3 {
		t.Fatalf("what a reading account sees: %+v", seen)
	}
	f.cookie = owner

	// The latest audit tells the changes; one recorded by mistake can go, and the log keeps both.
	second := uuid()
	mistaken := body(second, map[string]any{"Day": "1998-01-26", "Compared": 0, "Books": map[string]any{"Until": day, "Bookings": 3, "Income": 9000, "Spent": 2680}})
	f.atomic(a.saveCashAudit, save, mistaken)
	if got = list(); len(got) != 2 || got[0].ID != second || len(got[0].Changes) != 0 || *got[0].Opening != 100000 || got[0].Fingerprint == fingerprint || got[1].Changes != nil {
		t.Fatalf("two audits: %+v", got)
	}
	f.refused(409, auditStale, a.removeCashAudit, remove, map[string]any{"Event": f.event, "ID": second, "Revision": 2})
	f.atomic(a.removeCashAudit, remove, map[string]any{"Event": f.event, "ID": second, "Revision": 1})
	f.atomic(a.removeCashAudit, remove, map[string]any{"Event": f.event, "ID": second, "Revision": 1})
	// Who had no answer when it was recorded does not bring it back.
	f.refused(410, auditGone, a.saveCashAudit, save, mistaken)
	if got = list(); len(got) != 1 || len(got[0].Changes) != 3 {
		t.Fatalf("after the removal: %+v", got)
	}
	if got := f.value(`SELECT string_agg(action||' '||subject,',' ORDER BY id) FROM audit WHERE event=$1 AND action LIKE 'Kassenprüfung%'`, f.event); got !=
		"Kassenprüfung eingetragen 1998-01-25,Kassenprüfung geändert 1998-01-25,Kassenprüfung eingetragen 1998-01-26,Kassenprüfung entfernt 1998-01-26" {
		t.Fatalf("the log: %s", got)
	}
	if got := f.value("SELECT count(*)::text FROM audit WHERE event=$1 AND (changes::text LIKE '%Synthetic First%' OR changes::text LIKE '%Keep the slips%')", f.event); got != "0" {
		t.Fatal("the log names the auditors or quotes them")
	}

	// A closed year has its audit too, corrected or recorded once it is closed.
	closed := func(yes bool) {
		t.Helper()
		if _, err := f.owner.Exec(t.Context(), "UPDATE event_records SET closed=$2 WHERE id=$1", f.event, yes); err != nil {
			t.Fatal(err)
		}
		if _, err := f.owner.Exec(t.Context(), "UPDATE fiscal_years SET closed=$2 WHERE id=$1", year.ID, yes); err != nil {
			t.Fatal(err)
		}
	}
	closed(true)
	f.atomic(a.saveCashAudit, save, body(id, map[string]any{"Revision": 2, "Books": nil}))
	if got = list(); got[0].Revision != 3 || len(got[0].Changes) != 3 {
		t.Fatalf("the audit of a closed cashbook: %+v", got)
	}
	second = uuid()
	f.atomic(a.saveCashAudit, save, body(second, map[string]any{"Day": "1999-01-15", "Books": map[string]any{"Until": "1998-12-31", "Bookings": 5, "Income": 9010, "Spent": 2880}}))
	if got = list(); len(got) != 2 || got[0].ID != second {
		t.Fatalf("an audit recorded after the closing: %+v", got)
	}
	f.atomic(a.removeCashAudit, remove, map[string]any{"Event": f.event, "ID": second, "Revision": 1})
	closed(false)

	// A year with one is not empty, whatever became of its bookings. An event has none.
	if _, err := f.owner.Exec(t.Context(), "DELETE FROM entries WHERE event=$1", f.event); err != nil {
		t.Fatal(err)
	}
	f.refused(409, "A cash audit is on record for this fiscal year.", a.deleteYear, "/api/years/delete", map[string]string{"Year": year.ID})
	was, shorter, longer := eventDetails{year.Name, year.Starts, year.Ends}, eventDetails{year.Name, year.Starts, "1998-01-19"}, eventDetails{year.Name, year.Starts, "1999-03-31"}
	f.refused(409, "A cash audit falls outside the new date range.", a.editYear, "/api/years/edit", map[string]any{"Year": year.ID, "Previous": was, "Updated": shorter})
	f.atomic(a.editYear, "/api/years/edit", map[string]any{"Year": year.ID, "Previous": was, "Updated": longer})
	festival := f.atomic(a.events, "/api/events", map[string]any{"Name": "Synthetic festival", "Year": year.ID, "Starts": "1998-05-01", "Ends": "1998-05-02"}).(event)
	general := f.event
	f.event = festival.ID
	f.refused(422, "A cash audit is recorded for the general cashbook.", a.saveCashAudit, save, body(uuid(), nil))
	f.event = general
}
