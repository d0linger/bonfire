package main

import (
	"slices"
	"testing"
)

func TestDocumentedBalanceProblem(t *testing.T) {
	n := func(v int64) *int64 { return &v }
	ledger := accountBalance{ID: "cashbook", Cashbook: "cashbook", Ledger: true, Opening: n(10000), Actual: n(10300)}
	doc := func(opening, actual *int64) accountBalance {
		return accountBalance{Documented: true, Cashbook: "cashbook", Opening: opening, Actual: actual}
	}
	for _, c := range []struct {
		name     string
		accounts []accountBalance
		want     string
	}{
		{"nothing recorded", []accountBalance{doc(nil, nil), doc(nil, nil)}, ""},
		{"one account incomplete", []accountBalance{doc(n(6000), n(6100)), doc(n(4000), nil)},
			"Record the opening and observed balance of every documented account."},
		{"sum differs", []accountBalance{doc(n(6000), n(6100)), doc(n(4000), n(4100))},
			"The documented account balances do not add up to the cashbook's opening and observed balance."},
		{"sum matches", []accountBalance{doc(n(6000), n(6100)), doc(n(4000), n(4200))}, ""},
		// A second general cashbook in the same year keeps its own total out of the comparison.
		{"second cashbook", []accountBalance{doc(n(10000), n(10300)), {ID: "other", Cashbook: "other", Ledger: true, Opening: n(20000), Actual: n(20000)}}, ""},
		{"second cashbook's account", []accountBalance{doc(n(10000), n(10300)), {ID: "other", Cashbook: "other", Ledger: true, Opening: n(20000), Actual: n(20000)},
			{Documented: true, Cashbook: "other", Opening: n(20000), Actual: n(19000)}},
			"The documented account balances do not add up to the cashbook's opening and observed balance."},
		// An account shared by two cashbooks holds money of both, so they are compared together.
		{"shared account", []accountBalance{doc(n(30000), n(30300)), {ID: "other", Cashbook: "cashbook", Ledger: true, Opening: n(20000), Actual: n(20000)}}, ""},
		{"shared account, one cashbook without count", []accountBalance{doc(n(30000), n(30300)), {ID: "other", Cashbook: "cashbook", Ledger: true, Opening: n(20000)}},
			"The documented account balances do not add up to the cashbook's opening and observed balance."},
		// A workspace with account assignment holds part of the account's money on its own opening and
		// observed balance; the account's count includes it.
		{"share of a workspace with account assignment", []accountBalance{{Documented: true, Cashbook: "cashbook", Opening: n(30000), Actual: n(30500), OpeningElsewhere: 20000, ActualElsewhere: 20200}}, ""},
		{"that share left out of the count", []accountBalance{{Documented: true, Cashbook: "cashbook", Opening: n(10000), Actual: n(10300), OpeningElsewhere: 20000, ActualElsewhere: 20200}},
			"The documented account balances do not add up to the cashbook's opening and observed balance."},
		{"another group's share", []accountBalance{doc(n(10000), n(10300)), {ID: "other", Cashbook: "other", Ledger: true, Opening: n(0), Actual: n(0)},
			{Documented: true, Cashbook: "other", Opening: n(500), Actual: n(700), OpeningElsewhere: 500, ActualElsewhere: 700}}, ""},
	} {
		got := ""
		if err := documentedBalanceProblem(append(c.accounts, ledger)); err != nil {
			got = err.Error()
		}
		if got != c.want {
			t.Errorf("%s: got %q, want %q", c.name, got, c.want)
		}
	}
	if documentedBalanceProblem([]accountBalance{doc(n(10000), n(10300))}) == nil {
		t.Error("documented balances closed without a cashbook to compare them with")
	}
}

// A general cashbook kept in total mode books without accounts. Its fire accounts only document
// how its money is held: closing checks that they add up to the cashbook, not each account alone.
func TestDocumentedBalancesCloseTotalModeCashbook(t *testing.T) {
	f := newTxFixture(t)
	const day, next, later, closeYear = "2893-03-14", "2894-03-14", "2894-03-15", "Geschäftsjahr abschließen"
	const incomplete = "Record the opening and observed balance of every documented account."
	const differs = "The documented account balances do not add up to the cashbook's opening and observed balance."
	call := func(fn endpoint, path string, body any) any {
		t.Helper()
		out, err := f.request(t.Context(), fn, path, body)
		if err != nil {
			t.Fatal(err)
		}
		return out
	}
	cashbook := func(start, end string) (fiscalYear, string) {
		t.Helper()
		year := call(f.app.years, "/api/years", fiscalYear{Name: "Documented balances " + start[:4], Starts: start, Ends: end}).(fiscalYear)
		f.event = f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", year.ID)
		call(f.app.manage, "/api/manage", map[string]any{"Action": "accounts", "Accounts": false})
		return year, "/api/online?event=" + f.event
	}
	account := func(body map[string]any) any { return call(f.app.fireAccounts, "/api/fire-accounts", body) }
	year, path := cashbook(day, day)
	savings := account(map[string]any{"Action": "create", "Name": "Synthetic savings 2893"}).(string)
	till := account(map[string]any{"Action": "create", "Name": "Synthetic till 2893"}).(string)
	for _, id := range []string{savings, till} {
		account(map[string]any{"Action": "link", "ID": id, "Event": f.event})
	}
	balances := func(year string) map[string]accountBalance {
		t.Helper()
		out := map[string]accountBalance{}
		for _, b := range call(f.app.yearBalances, "/api/year-balances?year="+year, nil).([]accountBalance) {
			if b.Ledger {
				b.ID = "ledger"
			}
			out[b.ID] = b
		}
		return out
	}
	if b, ok := balances(year.ID)["ledger"]; !ok || b.Opening != nil || b.Actual != nil || b.Cashbook != f.event {
		t.Fatalf("a cashbook with documented accounts and no booking yet is missing from the comparison: %+v", b)
	}
	post := func(kind string, cents int64) op {
		return op{ID: uuid(), Target: uuid(), Kind: kind, Data: data{Label: kind, Date: day, Amount: amount(cents)}}
	}
	call(f.app.syncEvent, path, request{Ops: []op{post("opening", 10000), post("income", 300), post("actual", 10300)}})
	listed := balances(year.ID)
	if b := listed["ledger"]; b.Opening == nil || *b.Opening != 10000 || b.Actual == nil || *b.Actual != 10300 || b.Incoming != 300 {
		t.Fatalf("cashbook total: %+v", b)
	}
	for _, id := range []string{savings, till} {
		if b := listed[id]; !b.Documented || !b.Shared || b.Cashbook != f.event || b.Opening != nil || b.Actual != nil {
			t.Fatalf("documented account %s: %+v", id, b)
		}
	}
	issues := func() []closingIssue {
		t.Helper()
		return call(f.app.syncEvent, path, request{ClosingPreview: true}).([]closingIssue)
	}
	if got := issues(); len(got) != 0 {
		t.Fatalf("a cashbook without recorded account balances did not close on its total: %v", got)
	}
	count := func(id string, revision int, opening, actual int64) {
		t.Helper()
		account(map[string]any{"Action": "count", "Year": year.ID, "ID": id, "Revision": revision, "Opening": opening, "Actual": actual})
	}
	count(savings, 0, 6000, 6100)
	if got := issues(); !slices.ContainsFunc(got, func(i closingIssue) bool { return i.Area == "annual-accounts" && i.Message == incomplete }) {
		t.Fatalf("an account without balances did not block closing: %v", got)
	}
	count(till, 0, 4000, 4100)
	if got := issues(); !slices.ContainsFunc(got, func(i closingIssue) bool { return i.Area == "annual-accounts" && i.Message == differs }) {
		t.Fatalf("balances that miss the cashbook by 1 EUR did not block closing: %v", got)
	}
	if _, err := f.request(t.Context(), f.app.syncEvent, path, request{Action: closeYear}); err == nil || err.Error() != differs {
		t.Fatalf("closing: got %v, want %q", err, differs)
	}
	// Each account now differs from its opening plus bookings, which it has none of; together they
	// give the cashbook's 100.00 opening and 103.00 observed balance.
	count(till, 1, 4000, 4200)
	if got := issues(); len(got) != 0 {
		t.Fatalf("matching documented balances did not pass: %v", got)
	}
	call(f.app.syncEvent, path, request{Action: closeYear})
	if got := f.value("SELECT closed::text FROM fiscal_years WHERE id=$1", year.ID); got != "true" {
		t.Fatalf("fiscal year closed: %s", got)
	}
	following, _ := cashbook(next, later)
	account(map[string]any{"Action": "link", "ID": savings, "Event": f.event})
	account(map[string]any{"Action": "carry", "Year": following.ID, "ID": savings, "Revision": 0})
	carried := balances(following.ID)[savings]
	if !carried.Documented || carried.Opening == nil || *carried.Opening != 6100 || carried.PriorActual == nil || *carried.PriorActual != 6100 {
		t.Fatalf("carried documented balance: %+v", carried)
	}
	// An auditor of the following year alone is not told what the year before ended with.
	auditor, before := f.stepAccount(roleAudit), f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", year.ID)
	for _, given := range []string{f.event, before} {
		f.value("INSERT INTO grants_event(username,event) VALUES($1,$2) RETURNING username", auditor.name, given)
		auditor.inside(func() {
			if b := balances(following.ID)[savings]; b.Opening == nil || (b.PriorActual != nil) != (given == before) {
				t.Fatalf("what an auditor is told of the year before, given it %v: %+v", given == before, b)
			}
		})
	}
	// The same account in a workspace with account assignment, declared after the cashbook's, stays
	// documented: the cashbook's bookings carry no account, so it has no expected balance of its own.
	fair := call(f.app.events, "/api/events", event{Name: "Documented fair", Year: following.ID, Starts: later, Ends: later}).(event)
	f.event = fair.ID
	call(f.app.manage, "/api/manage", map[string]any{"Action": "accounts", "Accounts": true})
	account(map[string]any{"Action": "link", "ID": savings, "Event": fair.ID})
	if mixed := balances(following.ID)[savings]; !mixed.Documented || mixed.Opening == nil || *mixed.Opening != 6100 {
		t.Fatalf("an account also used with account assignment lost its documented balance: %+v", mixed)
	}
	// The fair's share of the account counts with the fair's own opening and observed balance, and its
	// bookings stay listed under the account.
	local := f.value("SELECT local_id::text FROM fire_account_links WHERE event=$1 AND account=$2", fair.ID, savings)
	on := func(kind string, cents int64) op {
		return op{ID: uuid(), Target: uuid(), Kind: kind, Data: data{Label: kind, Date: later, Account: local, Amount: amount(cents)}}
	}
	call(f.app.syncEvent, "/api/online?event="+fair.ID, request{Ops: []op{on("opening", 500), on("income", 200), on("actual", 700)}})
	if shared := balances(following.ID)[savings]; shared.OpeningElsewhere != 500 || shared.ActualElsewhere != 700 || shared.Opening == nil || *shared.Opening != 6100 || shared.Incoming != 200 || len(shared.Lines) != 3 {
		t.Fatalf("the fair's share of a documented account: %+v", shared)
	}
}

func TestCashbookGroups(t *testing.T) {
	group := cashbookGroups(map[string][]string{"x": {"b", "a"}, "y": {"c"}, "z": {"d", "c"}, "w": {"f", "e", "b"}})
	for id, want := range map[string]string{"a": "a", "b": "a", "e": "a", "f": "a", "c": "c", "d": "c", "g": "g"} {
		if got := group(id); got != want {
			t.Errorf("cashbook %s: group %s, want %s", id, got, want)
		}
	}
}
