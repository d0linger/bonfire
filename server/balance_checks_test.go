package main

import (
	"errors"
	"testing"
)

// A check of the cash keeps what each account of a cashbook held on a day, once however often it
// is sent, and only for every account at a time.
func TestBalanceChecks(t *testing.T) {
	f := newTxFixture(t)
	const day, last = "2341-03-14", "2341-03-15"
	year := f.atomic(f.app.years, "/api/years", fiscalYear{Name: "Synthetic checks", Starts: day, Ends: last}).(fiscalYear)
	f.event = f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", year.ID)
	mode := func(accounts bool) {
		t.Helper()
		f.atomic(f.app.manage, "/api/manage", map[string]any{"Action": "accounts", "Accounts": accounts})
	}
	mode(false)
	// What the overview gets with the bookings, after a check that was sent before.
	ask := func(sent map[string]any) *cashState {
		t.Helper()
		if sent != nil {
			f.atomic(f.app.saveBalanceCheck, "/api/balance-checks", sent)
		}
		out, err := f.request(t.Context(), f.app.syncEvent, "/api/online?event="+f.event, request{})
		if err != nil {
			t.Fatal(err)
		}
		cash, _ := out.(map[string]any)["cash"].(*cashState)
		return cash
	}
	refused := func(code int, body map[string]any) {
		t.Helper()
		_, err := f.request(t.Context(), f.app.saveBalanceCheck, "/api/balance-checks", body)
		var p problem
		if !errors.As(err, &p) || p.code != code {
			t.Fatalf("%v: got %v, want a refusal with %d", body, err, code)
		}
	}
	check := func(id, day string, amounts map[string]int64) map[string]any {
		return map[string]any{"ID": id, "Event": f.event, "Day": day, "Amounts": amounts}
	}
	if got := ask(nil); got == nil || len(got.Accounts) != 0 || got.Check != nil {
		t.Fatalf("a cashbook without accounts: %+v", got)
	}
	// The year lies in the future of the server's clock, so it has no day to check yet.
	refused(422, check(uuid(), day, map[string]int64{}))
	const first, second = "2026-01-01", "2026-01-02"
	if _, err := f.owner.Exec(t.Context(), "UPDATE event_records SET starts=$2,ends=$3 WHERE id=$1", f.event, first, second); err != nil {
		t.Fatal(err)
	}
	refused(409, check(uuid(), first, map[string]int64{}))

	account := func(name string) string {
		t.Helper()
		id := f.atomic(f.app.fireAccounts, "/api/fire-accounts", map[string]any{"Action": "create", "Name": name}).(string)
		f.atomic(f.app.fireAccounts, "/api/fire-accounts", map[string]any{"Action": "link", "ID": id, "Event": f.event})
		return id
	}
	till, savings := account("Synthetic till 2341"), account("synthetic savings 2341")
	if got := ask(nil); len(got.Accounts) != 2 || got.Accounts[0].ID != savings || got.Check != nil {
		t.Fatalf("the accounts to check, by name: %+v", got)
	}
	amounts := map[string]int64{till: 4500, savings: 0}
	for _, bad := range []struct {
		code int
		body map[string]any
	}{
		{422, check(uuid(), "2025-12-31", amounts)},
		{422, check(uuid(), "2026-01-03", amounts)},
		{422, check(uuid(), "today", amounts)},
		{422, check("", first, amounts)},
		{409, check(uuid(), first, map[string]int64{till: 4500})},
		{409, check(uuid(), first, map[string]int64{till: 4500, uuid(): 0})},
		{422, check(uuid(), first, map[string]int64{till: 4500, savings: -1})},
		{422, check(uuid(), first, map[string]int64{till: 4500, savings: 1e12})},
	} {
		refused(bad.code, bad.body)
	}
	if got := f.value("SELECT count(*)::text FROM balance_checks WHERE event=$1", f.event); got != "0" {
		t.Fatalf("a refused check left %s rows", got)
	}

	id := uuid()
	got := ask(check(id, second, amounts))
	if got.Check == nil || got.Check.Day != second || len(got.Check.Accounts) != 2 ||
		got.Check.Accounts[0] != (statedBalance{savings, "synthetic savings 2341", 0}) || got.Check.Accounts[1] != (statedBalance{till, "Synthetic till 2341", 4500}) {
		t.Fatalf("the recorded check: %+v", got.Check)
	}
	order := got.Check.Order
	// Sent again after a lost answer, it is the same check.
	if again := ask(check(id, second, map[string]int64{till: 9999, savings: 0})); again.Check.Order != order || again.Check.Accounts[1].Amount != 4500 {
		t.Fatalf("the repeated check: %+v", again.Check)
	}
	// The latest day counts, whenever its check was entered; on one day the last check.
	if earlier := ask(check(uuid(), first, amounts)); earlier.Check.Day != second || earlier.Check.Order != order {
		t.Fatalf("a check of an earlier day became the latest: %+v", earlier.Check)
	}
	if newer := ask(check(uuid(), second, map[string]int64{till: 4400, savings: 0})); newer.Check.Order <= order || newer.Check.Accounts[1].Amount != 4400 {
		t.Fatalf("the newer check of the day: %+v", newer.Check)
	}
	if got := f.value("SELECT string_agg(subject,',' ORDER BY id) FROM audit WHERE event=$1 AND action='Kassa geprüft'", f.event); got != second+" · 4500 Cent,"+first+" · 4500 Cent,"+second+" · 4400 Cent" {
		t.Fatalf("the audit log has %q", got)
	}
	if got := f.value("SELECT string_agg(changes->'amount'->>'new_value',',' ORDER BY id) FROM audit WHERE event=$1 AND entity_type='balance_checks' AND action='CREATE'", f.event); got != "0,4500,0,4500,0,4400" {
		t.Fatalf("the change journal has the amounts %q", got)
	}
	// An account no longer in use is checked no more, and the last check still names it.
	f.atomic(f.app.fireAccounts, "/api/fire-accounts", map[string]any{"Action": "edit", "ID": savings, "Name": "synthetic savings 2341", "Active": false, "Revision": 1})
	if got := ask(nil); len(got.Accounts) != 1 || len(got.Check.Accounts) != 2 {
		t.Fatalf("after an account ended: %+v", got)
	}
	// With account assignment the books hold each account's balance themselves.
	mode(true)
	if got := ask(nil); got != nil {
		t.Fatalf("with account assignment: %+v", got)
	}
	refused(409, check(uuid(), second, map[string]int64{till: 4400}))
}
