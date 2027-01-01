package main

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"strconv"
	"strings"
	"testing"
)

// markOf is the mark of a line, told by what it is made of.
func markOf(said string) string { return "line:" + digestHex([]byte(said))[:32] }

// What a bank line stands for is kept beside the bookings: a booking for one line, a line once in whichever statement,
// and a booking that is deleted leaves its line open. The cashbook says up to which day every line was settled.
func TestBankComparison(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	const path = "/api/bank-lines"
	books := func(year string) string {
		t.Helper()
		made := f.atomic(a.years, "/api/years", fiscalYear{Name: "Synthetic bank " + year, Starts: year + "-01-01", Ends: year + "-12-31"}).(fiscalYear)
		f.event = f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", made.ID)
		f.atomic(a.manage, "/api/manage", map[string]any{"Action": "accounts", "Accounts": false})
		return f.event
	}
	before, event := books("1986"), books("1987")
	enter := func(event, day, label string) string {
		t.Helper()
		id := uuid()
		f.mustBook(event, op{ID: uuid(), Target: id, Kind: "expense", Data: data{Label: label, Date: day, Amount: amount(1250), Method: "Überweisung"}})
		return id
	}
	file := digestHex([]byte("Synthetic statement " + uuid()))
	// What the bank states on the line of each booking: less than nothing, as money went out.
	bank := map[string]int64{}
	// What a page tells that just read the lines: marks are all those of the file once none is open any more.
	found := func(event string, marks []string, lines ...bankLine) bankComparison {
		t.Helper()
		year := f.value("SELECT extract(year FROM starts)::text FROM events WHERE id=$1", event)
		q := bankComparison{Event: event, File: file, Since: year + "-03-01", Until: year + "-03-31", Marks: marks}
		for _, line := range lines {
			was := f.value("SELECT coalesce((SELECT coalesce(booked_in||' '||entry,reason) FROM bank_lines WHERE event=$1 AND mark=$2),'')", event, line.Mark)
			q.Settled = append(q.Settled, settledLine{line, year + "-03-01", bank[line.Entry], was})
		}
		return q
	}
	stored := func(event string) (lines, elsewhere []string, statements []bankStatement) {
		t.Helper()
		got, err := f.request(t.Context(), a.bankLines, path+"?event="+event, nil)
		if err != nil {
			t.Fatal(err)
		}
		all := got.(struct {
			Lines, Elsewhere []keptLine
			Statements       []bankStatement
		})
		for to, from := range map[*[]string][]keptLine{&lines: all.Lines, &elsewhere: all.Elsewhere} {
			for _, l := range from {
				*to = append(*to, l.Mark+"="+l.Entry+l.Reason)
			}
			slices.Sort(*to)
		}
		return lines, elsewhere, all.Statements
	}
	want := func(event string, want ...string) {
		t.Helper()
		slices.Sort(want)
		if got, _, _ := stored(event); !slices.Equal(got, want) {
			t.Fatalf("recorded %q, want %q", got, want)
		}
	}
	logged := func() string {
		return f.value("SELECT coalesce(string_agg(action||' '||subject,', ' ORDER BY id),'') FROM audit WHERE event=$1 AND action LIKE '%Kontoausz%'", event)
	}

	fuel, hose := enter(event, "1987-03-02", "Synthetic fuel"), enter(event, "1987-03-09", "Synthetic hose")
	december := enter(before, "1986-12-30", "Synthetic December bill")
	bank[fuel], bank[hose], bank[december] = -1250, -1250, -1250
	f.atomic(a.compareBank, path, found(event, nil, bankLine{markOf("A"), event, fuel, ""}, bankLine{markOf("b"), "", "", "cash"}))
	f.atomic(a.compareBank, path, found(event, nil, bankLine{markOf("A"), event, fuel, ""})) // Once more, as after a lost answer.
	want(event, markOf("b")+"=cash", markOf("A")+"="+fuel)
	if got := logged(); got != "Zeilen eines Kontoauszugs geklärt 1987-03-31" {
		t.Fatalf("the log: %s", got)
	}
	// A booking stands for one line only, also in the cashbook of the next year. Two lines may swap theirs at once.
	f.refused(409, "Another line stands for one of these bookings already.", a.compareBank, path, found(event, nil, bankLine{markOf("C"), event, fuel, ""}))
	f.refused(409, "Another line stands for one of these bookings already.", a.compareBank, path, found(event, nil, bankLine{markOf("C"), event, hose, ""}, bankLine{markOf("D"), event, hose, ""}))
	f.atomic(a.compareBank, path, found(event, nil, bankLine{markOf("C"), event, hose, ""}))
	f.atomic(a.compareBank, path, found(event, nil, bankLine{markOf("C"), event, fuel, ""}, bankLine{markOf("A"), event, hose, ""}))
	want(event, markOf("b")+"=cash", markOf("A")+"="+hose, markOf("C")+"="+fuel)
	f.atomic(a.compareBank, path, found(event, nil, bankLine{markOf("D"), before, december, ""}))
	if _, elsewhere, _ := stored(before); !slices.Contains(elsewhere, markOf("D")+"="+december) {
		t.Fatalf("the cashbook before does not see that its booking is taken: %q", elsewhere)
	}
	f.refused(409, "Another line stands for one of these bookings already.", a.compareBank, path, found(before, nil, bankLine{markOf("E"), before, december, ""}))

	// A line that is settled is not booked from any statement. Taken back, it is.
	raw := []byte("Synthetic statement file " + uuid())
	source := op{ID: uuid(), Kind: "import-source", Target: "source:" + digestHex(raw), Data: data{
		Date: "1987-03-31", Label: "Synthetic statement", Reference: digestHex(raw), Filename: "statement.csv", Status: "Bank", File: base64.StdEncoding.EncodeToString(raw),
	}}
	booked := op{ID: uuid(), Kind: "income", Target: "import:" + source.Data.Reference + ":2", Data: data{
		Date: "1987-03-12", Label: "Synthetic deposit", Amount: amount(5000), Method: "Überweisung", Reference: source.Target, Note: "From the statement",
		Fields: map[string]string{"sheet": "Bank", "cell": "2", "bankMark": markOf("b")},
	}}
	post := func(operations ...op) error {
		_, err := f.request(t.Context(), a.syncEvent, "/api/online?event="+event, request{Ops: operations})
		return err
	}
	if err := post(source); err != nil {
		t.Fatal(err)
	}
	if p := (problem{}); !errors.As(post(booked), &p) || p.code != 409 {
		t.Fatalf("a settled line was booked: %v", p)
	}
	f.atomic(a.compareBank, path, found(event, nil, bankLine{Mark: markOf("b")}))
	booked.ID = uuid()
	if err := post(booked); err != nil {
		t.Fatalf("a line taken back was refused: %v", err)
	}
	bank[booked.Target] = 5000

	// Once every line is settled the cashbook says so to everyone who opens it, and how many of them are open again since.
	compared := func() string {
		t.Helper()
		out, err := f.request(t.Context(), a.syncEvent, "/api/online?event="+event, request{})
		if err != nil {
			t.Fatal(err)
		}
		said := []string{}
		for _, s := range out.(map[string]any)["bankStatements"].([]bankStatement) {
			said = append(said, fmt.Sprint(s.Since, " ", s.Until, " ", s.Lines, " ", s.Open))
		}
		return strings.Join(said, ", ")
	}
	if got := compared(); got != "" {
		t.Fatalf("compared before every line was settled: %s", got)
	}
	all := []string{markOf("A"), markOf("b"), markOf("C"), markOf("D")}
	f.refused(409, "One of these lines was booked or settled meanwhile.", a.compareBank, path, found(event, all))
	f.atomic(a.compareBank, path, found(event, all, bankLine{markOf("b"), event, booked.Target, ""}))
	f.atomic(a.compareBank, path, found(event, all, bankLine{markOf("b"), event, booked.Target, ""}))
	stands := func(want string) {
		t.Helper()
		if got := compared(); got != want {
			t.Fatalf("compared: %s, want %s", got, want)
		}
	}
	stands("1987-03-01 1987-03-31 4 0")
	// Another statement has one of them too, and there it is taken back, then settled again.
	other := func(marks []string, lines ...bankLine) bankComparison {
		q := found(event, marks, lines...)
		q.File, q.Since, q.Until = digestHex([]byte("Synthetic other statement")), "1987-03-20", "1987-04-10"
		return q
	}
	f.atomic(a.compareBank, path, other(nil, bankLine{Mark: markOf("C")}))
	stands("1987-03-01 1987-03-31 4 1")
	f.atomic(a.compareBank, path, other([]string{markOf("C")}, bankLine{markOf("C"), event, fuel, ""}))
	stands("1987-03-20 1987-04-10 1 0, 1987-03-01 1987-03-31 4 0")
	if got := logged(); strings.Count(got, "Kontoauszug verglichen") != 2 {
		t.Fatalf("the log: %s", got)
	}

	// A booking that states another amount, or is deleted, leaves its line open.
	corrected := func(cents, base int64) {
		t.Helper()
		f.mustBook(event, op{ID: uuid(), Target: fuel, Kind: "expense", Base: base, Data: data{Label: "Synthetic fuel", Date: "1987-03-02", Amount: amount(cents), Method: "Überweisung", Note: "Misread"}})
	}
	corrected(1520, 1)
	stands("1987-03-20 1987-04-10 1 1, 1987-03-01 1987-03-31 4 1")
	// A page that did not see it yet decides the same once more: the bank's amount counts.
	again := found(event, nil, bankLine{markOf("C"), event, fuel, ""})
	f.refused(409, "One of these lines was booked or settled meanwhile.", a.compareBank, path, again)
	corrected(1250, 2)
	stands("1987-03-20 1987-04-10 1 1, 1987-03-01 1987-03-31 4 1")
	f.atomic(a.compareBank, path, again)
	// What the bank does not say of it may change.
	f.mustBook(event, op{ID: uuid(), Target: fuel, Kind: "expense", Base: 3, Data: data{Label: "Synthetic fuel for the pump", Date: "1987-03-03", Amount: amount(1250), Method: "Überweisung", Note: "Clearer"}})
	stands("1987-03-20 1987-04-10 1 0, 1987-03-01 1987-03-31 4 0")
	f.event = event
	f.atomic(a.changeEventEntry, "/api/events/entries", map[string]any{"Action": "remove", "Event": event, "Target": hose, "Request": uuid(), "Revision": 1, "Reason": "Entered twice"})
	want(event, markOf("b")+"="+booked.Target, markOf("C")+"="+fuel, markOf("D")+"="+december)
	stands("1987-03-20 1987-04-10 1 0, 1987-03-01 1987-03-31 4 1")

	// Two windows with the same statement: the second cannot undo what the first decided, and the same once more is no matter.
	told := func(line bankLine, was string) bankComparison {
		q := found(event, nil)
		q.Settled = []settledLine{{line, "1987-03-01", bank[line.Entry], was}}
		return q
	}
	f.atomic(a.compareBank, path, told(bankLine{markOf("H"), "", "", "cash"}, ""))
	f.atomic(a.compareBank, path, told(bankLine{markOf("H"), "", "", "cash"}, ""))
	for name, late := range map[string]bankComparison{"another reason": told(bankLine{markOf("H"), "", "", "other"}, ""), "open again": told(bankLine{Mark: markOf("C")}, "several"), "another booking": told(bankLine{markOf("C"), event, booked.Target, ""}, "")} {
		if _, err := f.request(t.Context(), a.compareBank, path, late); err != errLineChanged {
			t.Errorf("%s in a second window: %v", name, err)
		}
	}
	// A line whose booking is gone stands for nothing, whatever a page still shows.
	f.atomic(a.compareBank, path, told(bankLine{markOf("A"), "", "", "several"}, event+" "+hose))
	want(event, markOf("b")+"="+booked.Target, markOf("A")+"=several", markOf("C")+"="+fuel, markOf("D")+"="+december, markOf("H")+"=cash")
	stands("1987-03-20 1987-04-10 1 0, 1987-03-01 1987-03-31 4 0")

	// A closed year can be compared, and stays as it is.
	const bookings = "SELECT md5(string_agg(e::text,',' ORDER BY id)) FROM entries e WHERE event=$1"
	closed, kept := func(closed bool) {
		t.Helper()
		if _, err := f.owner.Exec(t.Context(), "UPDATE event_records SET closed=$2 WHERE id=$1", event, closed); err != nil {
			t.Fatal(err)
		}
	}, f.value(bookings, event)
	closed(true)
	f.atomic(a.compareBank, path, found(event, nil, bankLine{markOf("F"), "", "", "several"}))
	closed(false)
	if got := f.value(bookings, event); got != kept {
		t.Fatal("comparing a closed year changed its bookings")
	}

	day, span, undated := found(event, nil), found(event, nil), found(event, nil, bankLine{markOf("A"), "", "", "cash"})
	day.Until, span.Since, undated.Settled[0].Day = "1988-01-04", "1987-04-01", ""
	f.refused(422, "A bank statement is compared with the general cashbook of its fiscal year.", a.compareBank, path, day)
	for name, wrong := range map[string]bankComparison{
		"a line without its day": undated, "an end before its beginning": span, "a bank's own reference": found(event, nil, bankLine{"ref:A", "", "", "cash"}),
		"no mark": found(event, nil, bankLine{"A", "", "", "cash"}), "an unknown reason": found(event, nil, bankLine{markOf("A"), "", "", "Cash"}),
		"a booking and a reason": found(event, nil, bankLine{markOf("A"), event, fuel, "cash"}), "a booking without its workspace": found(event, nil, bankLine{markOf("A"), "", fuel, ""}),
		"a line twice": found(event, nil, bankLine{markOf("G"), "", "", "cash"}, bankLine{markOf("G"), "", "", "other"}), "no file": {Event: event, Since: "1987-03-01", Until: "1987-03-02"}, "no mark of all": found(event, []string{"A"}),
	} {
		if _, err := f.request(t.Context(), a.compareBank, path, wrong); err == nil || !strings.Contains(err.Error(), "Invalid input.") {
			t.Errorf("%s: %v", name, err)
		}
	}
	f.refused(410, "A booking was deleted meanwhile.", a.compareBank, path, found(event, nil, bankLine{markOf("A"), event, hose, ""}))
	elsewhere := found(event, nil)
	elsewhere.Account = uuid()
	f.refused(422, "Choose the account the statement belongs to.", a.compareBank, path, elsewhere)

	// Who only reads learns up to which day the cashbook was compared, and compares nothing.
	cookie := secret()
	f.value("INSERT INTO users(name,password,role) VALUES('synthetic-bank-1987','unused','Read') RETURNING name")
	f.value("INSERT INTO sessions(token,username,expires) VALUES($1,'synthetic-bank-1987',now()+interval '1 hour') RETURNING username", hash(cookie))
	f.value("INSERT INTO grants_event(event,username) VALUES($1,'synthetic-bank-1987') RETURNING username", event)
	for method, fn := range map[string]endpoint{"GET": a.bankLines, "POST": a.compareBank} {
		r := httptest.NewRequestWithContext(t.Context(), method, path+"?event="+event, strings.NewReader(`{"Event":"`+event+`","File":"`+file+`","Since":"1987-03-01","Until":"1987-03-31"}`))
		r.AddCookie(&http.Cookie{Name: "bonfire_session", Value: cookie})
		if _, err := fn(t.Context(), httptest.NewRecorder(), r); err != (problem{403, bookkeepOnly}) {
			t.Errorf("%s by a reading account: %v", method, err)
		}
	}
}

// A missing line is booked together with what it stands for, or not at all. The booking is one like any other: it can be
// moved into an event, where its line follows it, and deleted, which leaves the line open.
func TestBankLinesAreBooked(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	const path, changes, bookings = "/api/bank-lines", "/api/events/entries", "SELECT count(*)::text FROM entries WHERE data->>'Label'='Synthetic bank fee 1989' AND event=$1"
	year := f.atomic(a.years, "/api/years", fiscalYear{Name: "Synthetic booked lines", Starts: "1989-01-01", Ends: "1989-12-31"}).(fiscalYear)
	fair := f.atomic(a.events, "/api/events", event{Name: "Synthetic booked fair", Year: year.ID, Starts: "1989-06-01", Ends: "1989-06-02"}).(event).ID
	ledger := f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", year.ID)
	f.event = ledger
	f.atomic(a.manage, "/api/manage", map[string]any{"Action": "accounts", "Accounts": false})
	fee := func(mark, day string) lineBooking {
		return lineBooking{Mark: mark, Target: uuid(), Kind: "expense", Data: data{
			Label: "Synthetic bank fee 1989", Date: day, Amount: amount(790), Method: "Überweisung", Fields: map[string]string{"issuer": "Synthetic bank"},
		}}
	}
	found := func(marks []string, lines []settledLine, booked ...lineBooking) bankComparison {
		return bankComparison{Event: ledger, File: digestHex([]byte("Synthetic booked statement")), Since: "1989-03-01", Until: "1989-03-31", Settled: lines, Bookings: booked, Marks: marks}
	}
	want := func(booked string, want ...string) {
		t.Helper()
		slices.Sort(want)
		if got := f.value(bookings, ledger); got != booked {
			t.Fatalf("%s bookings in the cashbook, want %s", got, booked)
		}
		if got := f.value("SELECT coalesce(string_agg(mark||'='||coalesce(booked_in||' '||entry,reason),',' ORDER BY mark),'') FROM bank_lines WHERE event=$1", ledger); got != strings.Join(want, ",") {
			t.Fatalf("recorded %s, want %s", got, want)
		}
	}
	first, second, dated := fee(markOf("A"), "1989-03-04"), fee(markOf("B"), "1989-03-05"), fee(markOf("B"), "1990-03-05")
	if _, err := f.request(t.Context(), a.compareBank, path, found(nil, nil, first, dated)); err == nil {
		t.Fatal("a line outside of the fiscal year was booked")
	}
	want("0")
	f.atomic(a.compareBank, path, found(nil, nil, first))
	want("1", markOf("A")+"="+ledger+" "+first.Target)
	// Once more, as after a lost answer or from another window: nothing is booked twice, and nothing beside it.
	f.refused(409, "One of these lines was booked or settled meanwhile.", a.compareBank, path, found(nil, nil, second, first))
	f.refused(409, "One of these lines was booked or settled meanwhile.", a.compareBank, path, found(nil, nil, fee(markOf("A"), "1989-03-04")))
	want("1", markOf("A")+"="+ledger+" "+first.Target)
	// One that needed none is booked after all, and no line is open any more.
	all := []string{markOf("A"), markOf("B"), markOf("C")}
	f.atomic(a.compareBank, path, found(nil, []settledLine{{bankLine: bankLine{Mark: markOf("B"), Reason: "other"}, Day: "1989-03-05", Amount: -790}}))
	f.atomic(a.compareBank, path, found(all, []settledLine{{bankLine: bankLine{Mark: markOf("B")}, Day: "1989-03-05", Was: "other"}, {bankLine: bankLine{Mark: markOf("C"), Reason: "cash"}, Day: "1989-03-06", Amount: 40000}}, second))
	want("2", markOf("A")+"="+ledger+" "+first.Target, markOf("B")+"="+ledger+" "+second.Target, markOf("C")+"=cash")
	// The bank's own day and amount tell a line in another kind of file.
	if got := f.value("SELECT string_agg(day||' '||amount,', ' ORDER BY day) FROM bank_lines WHERE event=$1", ledger); got != "1989-03-04 -790, 1989-03-05 -790, 1989-03-06 40000" {
		t.Fatalf("what the bank states: %s", got)
	}
	if got := f.value("SELECT string_agg(action||' '||subject,', ' ORDER BY id) FROM audit WHERE event=$1 AND action LIKE '%Kontoausz%'", ledger); !strings.HasSuffix(got, ", Kontoauszug verglichen 1989-03-31") {
		t.Fatalf("the log: %s", got)
	}

	f.atomic(a.changeEventEntry, changes, eventEntryChange{Event: ledger, Target: first.Target, Request: uuid(), Action: "move", Destination: fair, Reason: "Belongs there", Revision: 1})
	moved := f.value("SELECT id FROM entries WHERE event=$1 AND data->>'Label'='Synthetic bank fee 1989'", fair)
	want("1", markOf("A")+"="+fair+" "+moved, markOf("B")+"="+ledger+" "+second.Target, markOf("C")+"=cash")
	f.atomic(a.changeEventEntry, changes, eventEntryChange{Event: ledger, Target: second.Target, Request: uuid(), Action: "remove", Reason: "Entered twice", Revision: 1})
	want("0", markOf("A")+"="+fair+" "+moved, markOf("C")+"=cash")
	third := fee(markOf("B"), "1989-03-05")
	f.atomic(a.compareBank, path, found(all, nil, third))
	// Corrected since, it does not stand for the line again when the answer got lost and the same is sent once more.
	corrected := third.Data
	corrected.Amount, corrected.Note = amount(890), "Misread"
	f.mustBook(ledger, op{ID: uuid(), Target: third.Target, Kind: "expense", Base: 1, Data: corrected})
	f.refused(409, "This entry conflicts with the current records.", a.compareBank, path, found(all, nil, third))
	want("1", markOf("A")+"="+fair+" "+moved, markOf("C")+"=cash")

	// A booking entered for a line in a form of its own is stored together with that line, or not at all: another window may
	// have booked it while the form was open.
	form := func() request {
		b, online := fee(markOf("B"), "1989-03-05"), found(all, nil)
		online.Settled = []settledLine{{bankLine: bankLine{b.Mark, ledger, b.Target, ""}, Day: "1989-03-05", Amount: -790}}
		return request{Ops: []op{{ID: uuid(), Target: b.Target, Kind: b.Kind, Data: b.Data}}, Bank: &online}
	}
	save := func(q request) error {
		_, err := f.request(t.Context(), a.syncEvent, "/api/online?event="+ledger, q)
		return err
	}
	here, there := form(), form()
	for range 2 { // Once more, as after a lost answer.
		if err := save(here); err != nil {
			t.Fatal(err)
		}
		want("2", markOf("A")+"="+fair+" "+moved, markOf("B")+"="+ledger+" "+here.Ops[0].Target, markOf("C")+"=cash")
	}
	if err := save(there); err != errLineChanged {
		t.Fatalf("a line booked meanwhile: %v", err)
	}
	want("2", markOf("A")+"="+fair+" "+moved, markOf("B")+"="+ledger+" "+here.Ops[0].Target, markOf("C")+"=cash")
	alone, twice := form(), form()
	alone.Ops, twice.Bank.Bookings = nil, []lineBooking{fee(markOf("D"), "1989-03-05")}
	for name, q := range map[string]request{"a line without its booking": alone, "a booking of the page's own beside it": twice} {
		if err := save(q); err == nil || !strings.Contains(err.Error(), "Invalid input.") {
			t.Errorf("%s: %v", name, err)
		}
	}
	want("2", markOf("A")+"="+fair+" "+moved, markOf("B")+"="+ledger+" "+here.Ops[0].Target, markOf("C")+"=cash")

	wrong := map[string]lineBooking{"no mark": fee("B", "1989-03-05"), "another kind": fee(markOf("D"), "1989-03-05"), "no target": fee(markOf("D"), "1989-03-05")}
	other, none := wrong["another kind"], wrong["no target"]
	other.Kind, none.Target = "import-source", "import:1"
	wrong["another kind"], wrong["no target"] = other, none
	for name, b := range wrong {
		if _, err := f.request(t.Context(), a.compareBank, path, found(nil, nil, b)); err == nil || !strings.Contains(err.Error(), "Invalid input.") {
			t.Errorf("%s: %v", name, err)
		}
	}
	// A closed year takes no booking any more.
	if _, err := f.owner.Exec(t.Context(), "UPDATE event_records SET closed=true WHERE id=$1", ledger); err != nil {
		t.Fatal(err)
	}
	f.refused(403, "Entry is locked.", a.compareBank, path, found(nil, nil, fee(markOf("D"), "1989-03-05")))
}

// Where the cashbook keeps accounts, a statement belongs to one of them, and a transfer between two stands for a line of each.
func TestBankComparisonOfAccounts(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	year := f.atomic(a.years, "/api/years", fiscalYear{Name: "Synthetic bank accounts", Starts: "1988-01-01", Ends: "1988-12-31"}).(fiscalYear)
	f.event = f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", year.ID)
	compare := func(account, mark, entry string, amount int64) bankComparison {
		line := settledLine{bankLine{mark, f.event, entry, ""}, "1988-02-01", amount, ""}
		return bankComparison{Event: f.event, Account: account, File: digestHex([]byte(account)), Since: "1988-02-01", Until: "1988-02-02", Marks: []string{mark}, Settled: []settledLine{line}}
	}
	// Compared before the cashbook keeps accounts.
	f.atomic(a.manage, "/api/manage", map[string]any{"Action": "accounts", "Accounts": false})
	fee := uuid()
	f.mustBook(f.event, op{ID: uuid(), Target: fee, Kind: "expense", Data: data{Label: "Synthetic fee", Date: "1988-02-02", Amount: amount(790), Method: "Überweisung"}})
	f.atomic(a.compareBank, "/api/bank-lines", compare("", markOf("0"), fee, -790))
	f.atomic(a.manage, "/api/manage", map[string]any{"Action": "accounts", "Accounts": true})
	accounts := make([]string, 2)
	for i := range accounts {
		accounts[i] = uuid()
		f.mustBook(f.event, op{ID: uuid(), Target: accounts[i], Kind: "account", Data: data{Label: fmt.Sprint("Synthetic bank ", i), Date: "1988-01-01"}})
	}
	moved := uuid()
	f.mustBook(f.event, op{ID: uuid(), Target: moved, Kind: "transfer", Data: data{Label: "Synthetic transfer", Date: "1988-02-01", Amount: amount(9900), Account: accounts[0], To: accounts[1]}})
	sides := map[string]int64{accounts[0]: -9900, accounts[1]: 9900}
	for account, cents := range sides {
		f.refused(409, "One of these lines was booked or settled meanwhile.", a.compareBank, "/api/bank-lines", compare(account, markOf(account+":1"), moved, -cents))
		f.atomic(a.compareBank, "/api/bank-lines", compare(account, markOf(account+":1"), moved, cents))
	}
	f.refused(409, "Another line stands for one of these bookings already.", a.compareBank, "/api/bank-lines", compare(accounts[1], markOf(accounts[1]+":2"), moved, 9900))
	// The line from before is the same booking's on its account as well, under the mark it bears there. No other one is.
	f.atomic(a.compareBank, "/api/bank-lines", compare(accounts[0], markOf(accounts[0]+":0"), fee, -790))
	f.refused(409, "Another line stands for one of these bookings already.", a.compareBank, "/api/bank-lines", compare(accounts[0], markOf(accounts[0]+":3"), fee, -790))
	got, err := f.request(t.Context(), a.bankLines, "/api/bank-lines?event="+f.event, nil)
	if err != nil {
		t.Fatal(err)
	}
	said, err := json.Marshal(got)
	if err != nil {
		t.Fatal(err)
	}
	for account, cents := range sides {
		if want := fmt.Sprintf(`{"Mark":"%s","Event":"%s","Entry":"%s","Reason":"","Account":"%s","Day":"1988-02-01","Amount":%d}`, markOf(account+":1"), f.event, moved, account, cents); !strings.Contains(string(said), want) {
			t.Fatalf("the lines do not say their account: %s", said)
		}
	}
	f.refused(422, "Choose the account the statement belongs to.", a.compareBank, "/api/bank-lines", compare("", markOf("3"), moved, 9900))
	if got := f.value("SELECT count(DISTINCT account)::text FROM bank_statements WHERE event=$1 AND account<>''", f.event); got != "2" {
		t.Fatalf("%s accounts compared, want 2", got)
	}

	// A booking that turns out to be on another account stands for no line of the former one any more. What was compared
	// before the cashbook kept accounts asked for none, and an event has accounts of its own.
	ledger, fair := f.event, f.atomic(a.events, "/api/events", event{Name: "Synthetic fair with accounts", Year: year.ID, Starts: "1988-06-01", Ends: "1988-06-02"}).(event).ID
	tills, drinks := make([]string, 2), uuid()
	for i := range tills {
		tills[i] = uuid()
		f.mustBook(fair, op{ID: uuid(), Target: tills[i], Kind: "account", Data: data{Label: fmt.Sprint("Synthetic fair bank ", i), Date: "1988-01-01"}})
	}
	f.mustBook(fair, op{ID: uuid(), Target: drinks, Kind: "expense", Data: data{Label: "Synthetic drinks", Date: "1988-02-01", Amount: amount(4400), Account: tills[0], Method: "Überweisung"}})
	beer := compare(accounts[0], markOf(accounts[0]+":4"), drinks, -4400)
	beer.Settled[0].Event = fair
	f.atomic(a.compareBank, "/api/bank-lines", beer)
	lines := func(want ...string) {
		t.Helper()
		got := f.value(`SELECT coalesce(string_agg(said,', ' ORDER BY said),'') FROM (SELECT split_part(e.data->>'Label',' ',2)||' '||
			CASE l.account WHEN '' THEN 'none' WHEN $2 THEN 'first' ELSE 'second' END AS said FROM bank_lines l JOIN entries e ON e.event=l.booked_in AND e.id=l.entry WHERE l.event=$1) AS l`, ledger, accounts[0])
		if got != strings.Join(want, ", ") {
			t.Fatalf("lines stand for %q, want %q", got, want)
		}
	}
	lines("drinks first", "fee first", "fee none", "transfer first", "transfer second")
	f.mustBook(ledger, op{ID: uuid(), Target: fee, Kind: "expense", Base: 1, Data: data{Label: "Synthetic fee", Date: "1988-02-02", Amount: amount(790), Account: accounts[1], Method: "Überweisung", Note: "The other account"}})
	lines("drinks first", "fee none", "transfer first", "transfer second")
	f.mustBook(ledger, op{ID: uuid(), Target: moved, Kind: "transfer", Base: 1, Data: data{Label: "Synthetic transfer", Date: "1988-02-01", Amount: amount(9900), Account: accounts[1], To: accounts[0], Note: "The other way"}})
	f.mustBook(fair, op{ID: uuid(), Target: drinks, Kind: "expense", Base: 1, Data: data{Label: "Synthetic drinks", Date: "1988-02-01", Amount: amount(4400), Account: tills[1], Method: "Überweisung", Note: "The other till"}})
	lines("drinks first", "fee none")
	// A window that still shows the accounts from before settles neither again.
	f.refused(409, "One of these lines was booked or settled meanwhile.", a.compareBank, "/api/bank-lines", compare(accounts[0], markOf(accounts[0]+":0"), fee, -790))
	f.refused(409, "One of these lines was booked or settled meanwhile.", a.compareBank, "/api/bank-lines", compare(accounts[0], markOf(accounts[0]+":1"), moved, -9900))
	f.atomic(a.compareBank, "/api/bank-lines", compare(accounts[0], markOf(accounts[0]+":1"), moved, 9900))
	f.atomic(a.compareBank, "/api/bank-lines", compare(accounts[1], markOf(accounts[1]+":0"), fee, -790))
	lines("drinks first", "fee none", "fee second", "transfer first")
	// Another amount is no longer the bank's, on whichever account.
	f.mustBook(fair, op{ID: uuid(), Target: drinks, Kind: "expense", Base: 2, Data: data{Label: "Synthetic drinks", Date: "1988-02-01", Amount: amount(4500), Account: tills[1], Method: "Überweisung", Note: "Misread"}})
	lines("fee none", "fee second", "transfer first")

	// Moved into the cashbook, a booking is on one of its accounts, and stands for a line of that one only.
	beer = compare(accounts[0], markOf(accounts[0]+":5"), drinks, -4500)
	beer.Settled[0].Event = fair
	f.atomic(a.compareBank, "/api/bank-lines", beer)
	move := func(label, from, to, account, other string) {
		t.Helper()
		revision, err := strconv.ParseInt(f.value("SELECT revision::text FROM entries WHERE event=$1 AND data->>'Label'=$2", from, label), 10, 64)
		if err != nil {
			t.Fatal(err)
		}
		f.atomic(a.changeEventEntry, "/api/events/entries", eventEntryChange{Event: from, Target: f.value("SELECT id FROM entries WHERE event=$1 AND data->>'Label'=$2", from, label),
			Request: uuid(), Action: "move", Destination: to, Account: account, To: other, Reason: "Belongs there", Revision: revision})
	}
	move("Synthetic drinks", fair, ledger, accounts[0], "")
	lines("drinks first", "fee none", "fee second", "transfer first")
	move("Synthetic drinks", ledger, fair, tills[0], "")
	lines("drinks first", "fee none", "fee second", "transfer first")
	move("Synthetic drinks", fair, ledger, accounts[1], "")
	lines("fee none", "fee second", "transfer first")
	// A transfer stands for a line of each account, and each goes along by itself.
	f.atomic(a.compareBank, "/api/bank-lines", compare(accounts[1], markOf(accounts[1]+":1"), moved, -9900))
	move("Synthetic transfer", ledger, fair, tills[1], tills[0])
	move("Synthetic transfer", fair, ledger, accounts[1], accounts[0])
	lines("fee none", "fee second", "transfer first", "transfer second")
	move("Synthetic transfer", ledger, fair, tills[1], tills[0])
	move("Synthetic transfer", fair, ledger, accounts[0], accounts[1])
	lines("fee none", "fee second")
}
