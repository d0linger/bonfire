package main

import (
	"errors"
	"strings"
	"testing"
)

// A shortest text is counted as the browser counts it, without the space around
// it, a longest one as it is stored.
func TestTextLengths(t *testing.T) {
	if short(" 😀a ", 3) || !short("  ab  ", 3) || !short("ää", 3) || !short(" ", 1) || short("\u0085ää", 3) || !short("\uFEFF\u00A0ää\u2028", 3) {
		t.Error("a shortest text is counted differently than in the browser")
	}
	if chars("äö😀") != 3 || chars(" a ") != 3 {
		t.Error("a longest text is not counted in the characters stored")
	}
	line := position{Description: strings.Repeat(" ", 201) + "x", QuantityMilli: 1000, UnitCents: 100}
	if _, err := amountPositions([]position{line}); err == nil {
		t.Error("the space before a description does not count towards its limit")
	}
	price := data{Status: "Freigegeben", Unit: "0,5 l", Category: "Getränke", Fields: map[string]string{"unitA": "0,5 l", "unitB": "0,3 l", "unitReason": "äää"}}
	if err := validatePrice(price); err != nil {
		t.Error("an approval a device already holds is refused:", err)
	}
}

// The first opening and the last observed balance stand for a span closed in
// parts; those within it must match the book balance of their day.
func TestBalancesOfAnEarlierPeriod(t *testing.T) {
	entry := func(kind, day, account string, cents, order int64) row {
		return row{ID: kind + day, Kind: kind, Data: data{Label: "Synthetic " + kind, Date: day, Account: account, Amount: amount(cents), BalanceOrder: order}}
	}
	for _, accounts := range []bool{false, true} {
		book := func() []row {
			return []row{
				{ID: "till", Kind: "account"},
				entry("opening", "2026-01-01", "till", 50000, 1), entry("income", "2026-01-20", "till", 2500, 2),
				entry("actual", "2026-01-31", "till", 52500, 3), entry("opening", "2026-02-01", "till", 52500, 4),
				entry("expense", "2026-02-01", "till", 500, 5), entry("actual", "2026-12-31", "till", 52000, 6),
			}
		}
		if err := checkBalance(book(), accounts, false); err != nil {
			t.Errorf("a year closed in parts does not close (account mode %t): %v", accounts, err)
		}
		for name, change := range map[string]func([]row){
			"observed balance": func(rows []row) { rows[3].Data.Amount = amount(52400) },
			"carried opening":  func(rows []row) { rows[4].Data.Amount = amount(52400) },
			"later correction": func(rows []row) { rows[2].Data.Amount = amount(2400) },
		} {
			rows := book()
			change(rows)
			if err := checkBalance(rows, accounts, false); err == nil || !strings.HasPrefix(err.Error(), "Correct this recorded balance first") {
				t.Errorf("%s (account mode %t): %v", name, accounts, err)
			}
		}
		// Of several the earliest is named, whatever order they are kept in.
		rows := book()
		rows[2].Data.Amount = amount(2400)
		rows[3], rows[4] = rows[4], rows[3]
		if err := checkBalance(rows, accounts, false); err == nil || !strings.HasSuffix(err.Error(), "Synthetic actual · 2026-01-31") {
			t.Errorf("of several differing balances (account mode %t): %v", accounts, err)
		}
		rows = book()
		rows[6].Data.Amount = amount(52500)
		if checkBalance(rows, accounts, false) == nil {
			t.Errorf("a difference at the end of the year was accepted (account mode %t)", accounts)
		}
		for _, index := range []int{1, 6} {
			twice := book()[index]
			twice.ID = "twice"
			if err := checkBalance(append(book(), twice), accounts, false); err == nil || !strings.HasPrefix(err.Error(), "Multiple") {
				t.Errorf("two balances of one day (account mode %t): %v", accounts, err)
			}
		}
	}
	// An account that only starts later within the span, first moved, then
	// observed, then carried: the carried opening starts nothing.
	rows := []row{
		{ID: "till", Kind: "account"}, {ID: "bank", Kind: "account"},
		entry("opening", "2026-01-01", "till", 1000, 1), entry("transfer", "2026-01-10", "till", 400, 2),
		entry("actual", "2026-01-31", "till", 600, 3), entry("actual", "2026-01-31", "bank", 400, 4),
		entry("opening", "2026-02-01", "till", 600, 5), entry("opening", "2026-02-01", "bank", 400, 6),
		entry("actual", "2026-02-28", "till", 600, 7), entry("actual", "2026-02-28", "bank", 400, 8),
	}
	rows[3].Data.To = "bank"
	if err := checkBalance(rows, true, false); err != nil {
		t.Error("an account without an opening of its own:", err)
	}
}

// A cashbook approved in parts closes its fiscal year, and the next one takes
// over the last balance, once. Before, it could never be closed.
func TestYearClosesAfterPeriods(t *testing.T) {
	f := newTxFixture(t)
	from, to, ledger, next := f.carryLedgers("2701", "2702")
	manage := func(workspace string, body map[string]string) (any, error) {
		f.event = workspace
		return f.request(t.Context(), f.app.manage, "/api/manage", body)
	}
	approve := func(start, end string) string {
		t.Helper()
		period := balanceEntry("period", start, 0)
		period.Data.To = end
		f.mustBook(ledger, period)
		id, err := manage(ledger, map[string]string{"Action": "period-close", "Target": period.Target})
		if err != nil {
			t.Fatal(err)
		}
		return id.(string)
	}
	f.mustBook(ledger, balanceEntry("opening", from.Starts, 50000), balanceEntry("income", "2701-01-15", 2500), balanceEntry("actual", "2701-01-31", 52500))
	january := approve(from.Starts, "2701-01-31")
	carried := balanceEntry("opening", "2701-02-01", 52500)
	carried.Data.Fields = map[string]string{"previous": january}
	f.mustBook(ledger, carried, balanceEntry("expense", "2701-06-01", 1500), balanceEntry("actual", "2701-06-30", 51000))
	approve("2701-02-01", "2701-06-30")
	// The rest of the year has no period of its own.
	f.mustBook(ledger, balanceEntry("income", "2701-11-01", 700), balanceEntry("actual", from.Ends, 51700))
	// The year's accounts name a balance within it that differs from the book.
	total := func(change string) (opening, actual, book int64, differing string) {
		t.Helper()
		tx, err := f.owner.Begin(t.Context())
		if err != nil {
			t.Fatal(err)
		}
		defer tx.Rollback(t.Context())
		if _, err = tx.Exec(t.Context(), "UPDATE entries SET data=jsonb_set(data,'{Amount}',$3::jsonb) WHERE event=$1 AND id=$2", ledger, carried.Target, change); err != nil {
			t.Fatal(err)
		}
		found, err := yearAccountBalances(t.Context(), tx, from.ID)
		if err != nil {
			t.Fatal(err)
		}
		for _, b := range found {
			if b.ID == ledger {
				if b.Differing != nil {
					differing = b.Differing.Kind + " · " + b.Differing.Label + " · " + b.Differing.Date
				}
				return *b.Opening, *b.Actual, b.Soll, differing
			}
		}
		t.Fatal("the cashbook is missing")
		return
	}
	named := "opening · " + carried.Data.Label + " · 2701-02-01"
	for change, want := range map[string]string{"52500": "", "52600": named, "0": named} {
		if opening, actual, book, differing := total(change); opening != 50000 || actual != 51700 || book != 51700 || differing != want {
			t.Fatalf("with %s carried within the year: opening %d, observed %d, book %d, differing %q", change, opening, actual, book, differing)
		}
	}
	if _, err := f.request(t.Context(), f.app.syncEvent, "/api/online?event="+ledger, request{Action: "Geschäftsjahr abschließen"}); err != nil {
		t.Fatal("the year does not close after its periods:", err)
	}
	lines, err := manage(next, map[string]string{"Action": "year-carry"})
	if err != nil {
		t.Fatal(err)
	}
	found := lines.([]yearCarryLine)
	if len(found) != 1 || found[0].Amount != 51700 {
		t.Fatalf("the next year takes over %+v", found)
	}
	if _, err = manage(next, map[string]string{"Action": "year-carry", "Target": found[0].Source, "Stamp": found[0].Stamp}); err != nil {
		t.Fatal(err)
	}
	if got := f.value("SELECT string_agg(data->>'Amount',',') FROM entries WHERE event=$1 AND kind='opening' AND data->>'Date'=$2", next, to.Starts); got != "51700" {
		t.Fatal("carried", got)
	}
}

// carries checks that no opening holds back what a closing leaves to carry,
// with a change made to the records first if one is given.
func (f *transactionFixture) carries(end, change string, args ...any) (refused bool) {
	f.t.Helper()
	tx, err := f.owner.Begin(f.t.Context())
	if err != nil {
		f.t.Fatal(err)
	}
	defer tx.Rollback(f.t.Context())
	if change != "" {
		if _, err = tx.Exec(f.t.Context(), change, args...); err != nil {
			f.t.Fatal(err)
		}
	}
	err = combinedCarry(f.t.Context(), tx, end)
	if refusal := (problem{}); err != nil && !errors.As(err, &refusal) {
		f.t.Fatal(err)
	}
	return err != nil
}

// Balances carried per account are one total once account assignment is off,
// so they do not hold back what other workspaces carry out of that closing.
func TestCarryBesideAccountsSwitchedOff(t *testing.T) {
	f := newTxFixture(t)
	from, _, ledger, _ := f.carryLedgers("2709", "2710")
	fair := f.atomic(f.app.events, "/api/events", event{Name: "Synthetic fair", Year: from.ID, Starts: from.Starts, Ends: from.Ends}).(event).ID
	manage := func(workspace string, body map[string]any) any {
		t.Helper()
		f.event = workspace
		return f.atomic(f.app.manage, "/api/manage", body)
	}
	for _, workspace := range []string{ledger, fair} {
		manage(workspace, map[string]any{"Action": "accounts", "Accounts": true})
	}
	accounts, box := []string{uuid(), uuid()}, uuid()
	at := func(kind, day, account string, cents int64) op {
		o := balanceEntry(kind, day, cents)
		o.Data.Account = account
		return o
	}
	for i, id := range accounts {
		held := op{ID: uuid(), Target: id, Kind: "account", Data: data{Label: "Synthetic purse " + id, Date: from.Starts}}
		f.mustBook(ledger, held, at("opening", from.Starts, id, int64(1000*(i+1))), at("actual", "2709-01-31", id, int64(1000*(i+1))))
	}
	f.mustBook(fair, op{ID: uuid(), Target: box, Kind: "account", Data: data{Label: "Synthetic box", Date: from.Starts}},
		at("opening", from.Starts, box, 700), at("actual", "2709-01-31", box, 700))
	period := balanceEntry("period", from.Starts, 0)
	period.Data.To = "2709-01-31"
	f.mustBook(ledger, period)
	closure := manage(ledger, map[string]any{"Action": "period-close", "Target": period.Target}).(string)
	// Also while only one of the two is carried, whatever the switch says.
	for i, id := range accounts {
		manage(ledger, map[string]any{"Action": "accounts", "Accounts": true})
		carried := at("opening", "2709-02-01", id, int64(1000*(i+1)))
		carried.Data.Fields = map[string]string{"previous": closure}
		f.mustBook(ledger, carried)
		for _, on := range []bool{true, false} {
			manage(ledger, map[string]any{"Action": "accounts", "Accounts": on})
			if f.carries("2709-01-31", "") {
				t.Fatalf("%d of two balances carried hold back others (account assignment %t)", i+1, on)
			}
		}
		// One account that took both balances does, although the sum agrees.
		const both = "UPDATE entries SET data=jsonb_set(data,'{Amount}','3000') WHERE event=$1 AND kind='opening' AND data->'Fields'->>'previous' IS NOT NULL"
		if i == 0 && !f.carries("2709-01-31", both, ledger) {
			t.Fatal("an account holding the balance of both does not hold back others")
		}
		// The total does not, also if the closing holds one of them without an account.
		const total = `WITH closing AS (UPDATE period_closures SET snapshot=replace(snapshot::text,$2,'')::jsonb WHERE ends='2709-01-31' RETURNING id)
			UPDATE entries SET data=data||'{"Account":"","Amount":3000}' WHERE event=$1 AND kind='opening' AND data->'Fields'->>'previous'=(SELECT id::text FROM closing)`
		if i == 0 && f.carries("2709-01-31", total, ledger, id) {
			t.Fatal("a carried total holds back others")
		}
	}
	// Those carried stay editable: a new label carries nothing again.
	kept := at("opening", "2709-02-01", accounts[1], 2000)
	kept.Target = f.value("SELECT id FROM entries WHERE event=$1 AND kind='opening' AND data->>'Date'=$2 AND data->>'Account'=$3", ledger, kept.Data.Date, accounts[1])
	kept.Base, kept.Data.Label, kept.Data.Note = 1, "Synthetic new label", "Synthetic wording"
	kept.Data.Fields = map[string]string{"previous": closure}
	f.mustBook(ledger, kept)
	if got := f.value("SELECT data->>'Account' FROM entries WHERE event=$1 AND id=$2", ledger, kept.Target); got != accounts[1] {
		t.Fatalf("a new label moved the balance to %q", got)
	}
	// Each still takes over its account's balance, so a closing names what it
	// lacks: without account assignment, one opening for the total.
	next := balanceEntry("period", "2709-02-01", 0)
	next.Data.To = "2709-02-28"
	f.mustBook(ledger, balanceEntry("actual", "2709-02-28", 3000), next)
	passing := at("opening", "2709-02-01", box, 700)
	passing.Data.Fields = kept.Data.Fields
	f.mustBook(fair, passing, at("actual", "2709-02-28", box, 700))
	manage(fair, map[string]any{"Action": "accounts", "Accounts": false})
	f.event = ledger
	if _, err := f.request(t.Context(), f.app.manage, "/api/manage", map[string]any{"Action": "period-close", "Target": next.Target}); err == nil || err.Error() != "Multiple opening balances exist for the same account." {
		t.Fatalf("closing on balances carried by account, without account assignment: %v", err)
	}
	manage(fair, map[string]any{"Action": "accounts", "Accounts": true})
	f.value("DELETE FROM entries WHERE event=$1 AND id=$2 RETURNING id", fair, passing.Target)
	// Carried as one total, a balance stays used once assignment is on again,
	// also if it was sent under another account: the total names none.
	other := uuid()
	f.mustBook(fair, op{ID: uuid(), Target: other, Kind: "account", Data: data{Label: "Synthetic drawer", Date: "2709-02-01"}})
	manage(fair, map[string]any{"Action": "accounts", "Accounts": false})
	own := at("opening", "2709-02-01", other, 700)
	own.Data.Fields = map[string]string{"previous": closure}
	if err := f.book(fair, own); err != nil {
		t.Fatal("beside a workspace whose account assignment is off:", err)
	}
	manage(fair, map[string]any{"Action": "accounts", "Accounts": true})
	again := at("opening", "2709-02-01", box, 700)
	again.Data.Fields = own.Data.Fields
	if err := f.book(fair, again); err == nil || !strings.Contains(err.Error(), "already been carried forward") {
		t.Fatalf("the total was carried again under an account: %v", err)
	}
	// It is still that closing's balance. What it lacks is its account.
	tx, err := f.owner.Begin(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	total := f.entriesOf(fair)
	if err = validateCarry(t.Context(), tx, fair, total); err != nil {
		t.Errorf("a carried total once account assignment is on again: %v", err)
	}
	if err = tx.Rollback(t.Context()); err != nil {
		t.Fatal(err)
	}
	if err = checkBalance(total, true, true); err == nil || !strings.Contains(err.Error(), "an account assignment is missing") {
		t.Errorf("a total without its account: %v", err)
	}
	// An approved balance names why it stays; the browser knows its days.
	late := at("actual", "2709-01-30", box, 800)
	if err := f.book(fair, late); err == nil || err.Error() != inApprovedPeriod {
		t.Fatalf("an entry in an approved period: %v", err)
	}
	out, err := f.request(t.Context(), f.app.syncEvent, "/api/online?event="+fair, request{})
	if err != nil {
		t.Fatal(err)
	}
	if days := out.(map[string]any)["approved"].([]map[string]any); len(days) != 1 || days[0]["Starts"] != from.Starts || days[0]["Ends"] != "2709-01-31" {
		t.Fatalf("approved periods %v", days)
	}
}

// A closing replaced by one with accounts leaves the total carried before under
// none of them. It stays used until it is corrected to one of the accounts.
func TestCarriedTotalOfReplacedClosing(t *testing.T) {
	f := newTxFixture(t)
	from, _, ledger, _ := f.carryLedgers("2713", "2714")
	manage := func(body map[string]any) any {
		t.Helper()
		f.event = ledger
		return f.atomic(f.app.manage, "/api/manage", body)
	}
	first, last, period := balanceEntry("opening", from.Starts, 3000), balanceEntry("actual", "2713-01-31", 3000), balanceEntry("period", from.Starts, 0)
	period.Data.To = "2713-01-31"
	f.mustBook(ledger, first, last, period)
	total := balanceEntry("opening", "2713-02-01", 3000)
	total.Data.Fields = map[string]string{"previous": manage(map[string]any{"Action": "period-close", "Target": period.Target}).(string)}
	f.mustBook(ledger, total)
	manage(map[string]any{"Action": "period-open", "Target": period.Target, "Reason": "Synthetic switch to accounts"})
	// Wording the total anew stays possible while its closing is open.
	total.ID, total.Base, total.Data.Label, total.Data.Note = uuid(), 1, "Synthetic new label", "Synthetic wording"
	f.mustBook(ledger, total)
	manage(map[string]any{"Action": "accounts", "Accounts": true})
	till, bank := uuid(), uuid()
	for _, id := range []string{till, bank} {
		f.mustBook(ledger, op{ID: uuid(), Target: id, Kind: "account", Data: data{Label: "Synthetic purse " + id, Date: from.Starts}})
	}
	split := func(o op, account string, cents int64) op {
		o.ID, o.Data.Account, o.Data.Amount, o.Data.Note = uuid(), account, amount(cents), "Synthetic split"
		return o
	}
	for _, o := range []op{first, last} {
		other := balanceEntry(o.Kind, o.Data.Date, 0)
		o.Base = 1
		f.mustBook(ledger, split(o, till, 1000), split(other, bank, 2000))
	}
	closure := map[string]string{"previous": manage(map[string]any{"Action": "period-close", "Target": period.Target}).(string)}
	carry := func(o op, account string, cents int64) error {
		o = split(o, account, cents)
		o.Data.Fields = closure
		return f.book(ledger, o)
	}
	for account, cents := range map[string]int64{till: 1000, bank: 2000} {
		if err := carry(balanceEntry("opening", "2713-02-01", 0), account, cents); err == nil || !strings.Contains(err.Error(), "already been carried forward") {
			t.Fatalf("carried beside the total: %v", err)
		}
	}
	total.Base = 2
	if err := carry(total, till, 1000); err != nil {
		t.Fatal("the total corrected to an account:", err)
	}
	if err := carry(balanceEntry("opening", "2713-02-01", 0), bank, 2000); err != nil {
		t.Fatal("the other account after it:", err)
	}
}

// Without account assignment a workspace holds one balance. What its records
// name as the account does not let the same balance be carried twice.
func TestCarryIgnoresTheAccountText(t *testing.T) {
	f := newTxFixture(t)
	from, _, ledger, _ := f.carryLedgers("2707", "2708")
	manage := func(action, target string) (any, error) {
		f.event = ledger
		return f.request(t.Context(), f.app.manage, "/api/manage", map[string]string{"Action": action, "Target": target, "Reason": "Synthetic reopening"})
	}
	must := func(out any, err error) any {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
		return out
	}
	observed, period := balanceEntry("actual", "2707-01-31", 50000), balanceEntry("period", from.Starts, 0)
	observed.Data.Account, period.Data.To = "Synthetic till", "2707-01-31"
	f.mustBook(ledger, balanceEntry("opening", from.Starts, 50000), observed, period)
	first := must(manage("period-close", period.Target)).(string)
	if held := must(manage("prior", "2707-02-01")).(priorPeriod).Actuals; len(held) != 1 || held[""] != 50000 {
		t.Fatalf("the form offers %v", held)
	}
	carry := func(o op, account, closure string) (op, error) {
		o.ID, o.Data.Account, o.Data.Fields = uuid(), account, map[string]string{"previous": closure}
		return o, f.book(ledger, o)
	}
	carried, err := carry(balanceEntry("opening", "2707-02-01", 50000), "Synthetic till", first)
	if err != nil {
		t.Fatal(err)
	}
	must(manage("period-open", period.Target))
	observed.ID, observed.Base, observed.Data.Account, observed.Data.Note = uuid(), 1, "Synthetic safe", "Synthetic correction"
	f.mustBook(ledger, observed)
	second := must(manage("period-close", period.Target)).(string)
	for _, day := range []string{"2707-02-01", "2707-03-01"} {
		if _, err = carry(balanceEntry("opening", day, 50000), "", second); err == nil || !strings.Contains(err.Error(), "already been carried forward") {
			t.Fatalf("the same balance was carried again on %s: %v", day, err)
		}
	}
	// The opening itself is corrected to the closing in force.
	carried.Base, carried.Data.Note = 1, "Synthetic correction"
	if _, err = carry(carried, "", second); err != nil {
		t.Fatal(err)
	}
	// It names no account, unlike the closing: a switch of the account
	// assignment does not turn it into one that holds back the others.
	for _, on := range []bool{true, false} {
		f.event = ledger
		f.atomic(f.app.manage, "/api/manage", map[string]any{"Action": "accounts", "Accounts": on})
		if f.carries("2707-01-31", "") {
			t.Fatal("a carried opening holds back others")
		}
	}
	// Nor does an account hold two balances of a kind on one day.
	for _, kind := range []string{"opening", "actual"} {
		day := map[string]string{"opening": "2707-02-01", "actual": "2707-02-28"}[kind]
		if kind == "actual" {
			f.mustBook(ledger, balanceEntry(kind, day, 50000))
		}
		twice := balanceEntry(kind, day, 50000)
		twice.Data.Account = "Synthetic safe"
		if err = f.book(ledger, twice); err == nil || !strings.Contains(err.Error(), "already exists") {
			t.Errorf("a second %s of the same day: %v", kind, err)
		}
		// Nor by moving one there; on its own day it can be corrected.
		later := balanceEntry(kind, "2707-03-15", 50000)
		f.mustBook(ledger, later)
		later.ID, later.Base, later.Data.Note = uuid(), 1, "Synthetic correction"
		f.mustBook(ledger, later)
		later.ID, later.Base, later.Data.Date = uuid(), 2, day
		if err = f.book(ledger, later); err == nil || !strings.Contains(err.Error(), "already exists") {
			t.Errorf("a %s moved to the day of another: %v", kind, err)
		}
	}
}
