package main

import (
	"errors"
	"testing"

	"github.com/jackc/pgx/v5"
)

// carryLedgers creates two fiscal years in a row and gives their cashbooks.
func (f *transactionFixture) carryLedgers(first, second string) (from, to fiscalYear, source, target string) {
	f.t.Helper()
	year := func(n string) fiscalYear {
		return f.atomic(f.app.years, "/api/years", fiscalYear{Name: "Carry link " + n, Starts: n + "-01-01", Ends: n + "-12-31"}).(fiscalYear)
	}
	ledger := func(y fiscalYear) string {
		return f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", y.ID)
	}
	from, to = year(first), year(second)
	return from, to, ledger(from), ledger(to)
}

func (f *transactionFixture) book(workspace string, ops ...op) error {
	f.t.Helper()
	_, err := f.request(f.t.Context(), f.app.syncEvent, "/api/online?event="+workspace, request{Ops: ops})
	return err
}

func (f *transactionFixture) mustBook(workspace string, ops ...op) {
	f.t.Helper()
	if err := f.book(workspace, ops...); err != nil {
		f.t.Fatal(err)
	}
}

// entriesOf reads a workspace's records as a closing does.
func (f *transactionFixture) entriesOf(workspace string) []row {
	f.t.Helper()
	found, err := f.owner.Query(f.t.Context(), "SELECT id,kind,device::text,revision,data FROM settlement_entries WHERE event=$1", workspace)
	if err != nil {
		f.t.Fatal(err)
	}
	rows, err := pgx.CollectRows(found, pgx.RowToStructByPos[row])
	if err != nil {
		f.t.Fatal(err)
	}
	return rows
}

func balanceEntry(kind, day string, cents int64) op {
	return op{ID: uuid(), Target: uuid(), Kind: kind, Data: data{Label: "Synthetic " + kind, Date: day, Amount: amount(cents)}}
}

// An opening carried from the prior year stays linked to that closing when it
// is edited, so a later change there is still noticed. Reviewing it against a
// new closing renews the link, and an amount of one's own ends it.
func TestEditedOpeningKeepsItsPriorYear(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	_, _, source, target := f.carryLedgers("2841", "2842")
	manage := func(workspace string, body map[string]string) (any, error) {
		f.event = workspace
		return f.request(t.Context(), a.manage, "/api/manage", body)
	}
	must := func(out any, err error) any {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
		return out
	}
	closeSource := func() {
		t.Helper()
		must(f.request(t.Context(), a.syncEvent, "/api/online?event="+source, request{Action: "Abschluss"}))
	}
	reopenSource := func() {
		t.Helper()
		must(manage(source, map[string]string{"Action": "reopen", "Reason": "Synthetic late receipt"}))
	}
	opened, held := balanceEntry("opening", "2841-01-01", 10000), balanceEntry("actual", "2841-12-31", 10000)
	f.mustBook(source, opened, held)
	recount := func(revision int64, cents int64) {
		t.Helper()
		for _, o := range []op{opened, held} {
			o.ID, o.Base, o.Data.Amount, o.Data.Note = uuid(), revision, amount(cents), "Synthetic recount"
			f.mustBook(source, o)
		}
	}
	closeSource()
	lines := must(manage(target, map[string]string{"Action": "year-carry"})).([]yearCarryLine)
	if len(lines) != 1 || lines[0].Amount != 10000 {
		t.Fatalf("prior-year closing: %+v", lines)
	}
	must(manage(target, map[string]string{"Action": "year-carry", "Target": source, "Stamp": lines[0].Stamp}))
	id := f.value("SELECT id FROM entries WHERE event=$1 AND kind='opening'", target)
	var revision int64 = 1
	// The booking form sends the fields it shows; it knows nothing of the link.
	edit := func(cents int64) {
		t.Helper()
		o := balanceEntry("opening", "2842-01-01", cents)
		o.Target, o.Base, o.Data.Note = id, revision, "Synthetic correction"
		f.mustBook(target, o)
		revision++
	}
	link := func() string {
		return f.value(`SELECT concat(data->'Fields'->>'yearSource','@',data->'Fields'->>'yearStamp') FROM entries WHERE event=$1 AND id=$2`, target, id)
	}
	carries := func() error {
		t.Helper()
		tx, err := a.db.Begin(t.Context())
		if err != nil {
			t.Fatal(err)
		}
		defer tx.Rollback(t.Context())
		return validateCarry(t.Context(), tx, target, f.entriesOf(target))
	}
	expect := func(step, want string, valid bool) {
		t.Helper()
		if got := link(); got != want {
			t.Fatalf("%s: link %s, want %s", step, got, want)
		}
		if err := carries(); (err == nil) != valid {
			t.Fatalf("%s: carry check %v", step, err)
		}
	}
	edit(10000)
	expect("changed description", source+"@1", true)

	// Closed again with the same balance: reviewing the opening renews the link.
	reopenSource()
	edit(10000)
	expect("edited while the prior year is open", source+"@1", false)
	closeSource()
	expect("prior year closed again", source+"@1", false)
	edit(10000)
	expect("reviewed against the new closing", source+"@2", true)

	// Closed again with another balance: an edit that leaves the old amount
	// does not pass for a review, the new balance does.
	reopenSource()
	recount(1, 12000)
	closeSource()
	edit(10000)
	expect("old balance kept", source+"@2", false)
	edit(12000)
	expect("new balance taken over", source+"@3", true)

	// An amount that is not the prior year's is entered by hand from then on.
	edit(11500)
	expect("own amount", "@", true)

	// The link still comes from the confirmed carry alone.
	forged := balanceEntry("opening", "2842-01-01", 12000)
	forged.Target, forged.Base, forged.Data.Note = id, revision, "Synthetic forgery"
	forged.Data.Fields = map[string]string{"yearSource": source, "yearStamp": "3"}
	if err := f.book(target, forged); err == nil {
		t.Fatal("an edit named its own prior-year source")
	}
}

// A period closing covers every workspace of its fiscal year. Each workspace
// carries its own balance out of it, and the next year's cashbook the
// cashbook's; no workspace takes over the money of another.
func TestPriorBalanceIsTheWorkspacesOwn(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	from, _, ledger, next := f.carryLedgers("2844", "2845")
	fair := func(name string) string {
		return f.atomic(a.events, "/api/events", event{Name: name, Year: from.ID, Starts: "2844-01-01", Ends: "2844-12-31"}).(event).ID
	}
	first, second := fair("Synthetic fair"), fair("Synthetic market")
	late := f.atomic(a.events, "/api/events", event{Name: "Synthetic late fair", Year: from.ID, Starts: "2844-11-01", Ends: "2844-11-02"}).(event).ID
	for workspace, cents := range map[string]int64{ledger: 50000, first: 7000, second: 300} {
		f.mustBook(workspace, balanceEntry("opening", "2844-01-01", cents), balanceEntry("actual", "2844-01-31", cents))
	}
	period := balanceEntry("period", "2844-01-01", 0)
	period.Data.To = "2844-01-31"
	f.mustBook(ledger, period)
	manage := func(workspace, action, target string) (any, error) {
		f.event = workspace
		return f.request(t.Context(), a.manage, "/api/manage", map[string]string{"Action": action, "Target": target})
	}
	closure, err := manage(ledger, "period-close", period.Target)
	if err != nil {
		t.Fatal(err)
	}
	for _, c := range []struct {
		name, workspace, start string
		cents                  int64
	}{
		{"cashbook", ledger, "2844-02-01", 50000},
		{"fair", first, "2844-02-01", 7000},
		{"market", second, "2844-02-01", 300},
		{"next year's cashbook", next, "2845-01-01", 50000},
	} {
		out, err := manage(c.workspace, "prior", c.start)
		if err != nil {
			t.Fatalf("%s: %v", c.name, err)
		}
		got := out.(priorPeriod)
		if got.ID != closure.(string) || len(got.Actuals) != 1 || got.Actuals[""] != c.cents {
			t.Fatalf("%s carries %v, want %d", c.name, got.Actuals, c.cents)
		}
	}
	// A workspace the closing holds no balance of has nothing to carry.
	var refused problem
	if out, err := manage(late, "prior", "2844-11-01"); !errors.As(err, &refused) {
		t.Fatalf("a workspace without a balance carries %+v (%v)", out, err)
	}
	// One workspace's carry does not use up another's.
	carried := func(day string, cents int64) op {
		o := balanceEntry("opening", day, cents)
		o.Data.Fields = map[string]string{"previous": closure.(string)}
		return o
	}
	f.mustBook(first, carried("2844-02-01", 7000))
	f.mustBook(second, carried("2844-02-01", 300))
	if err := f.book(first, carried("2844-02-01", 7000)); err == nil {
		t.Fatal("a workspace carried its balance twice")
	}
	if err := f.book(second, carried("2844-02-01", 7300)); err == nil {
		t.Fatal("a workspace carried the balances of two")
	}
	f.mustBook(ledger, carried("2844-02-01", 50000))
	if err := f.book(next, carried("2845-01-01", 50000)); err == nil {
		t.Fatal("the cashbook's balance was carried by two cashbooks")
	}
	// The next period checks each workspace's opening against its own balance.
	following := balanceEntry("period", "2844-02-01", 0)
	following.Data.To = "2844-02-28"
	f.mustBook(ledger, following)
	for workspace, cents := range map[string]int64{ledger: 50000, first: 7000, second: 300} {
		f.mustBook(workspace, balanceEntry("actual", "2844-02-28", cents))
	}
	if _, err := manage(ledger, "period-close", following.Target); err != nil {
		t.Fatal(err)
	}
}

// With account assignment several of last year's accounts may be carried into
// one. Its opening is reviewed against their sum.
func TestEditedOpeningOfJoinedAccounts(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	_, _, source, target := f.carryLedgers("2851", "2852")
	manage := func(workspace string, body map[string]any) any {
		t.Helper()
		f.event = workspace
		out, err := f.request(t.Context(), a.manage, "/api/manage", body)
		if err != nil {
			t.Fatal(err)
		}
		return out
	}
	account := func(workspace, day string) string {
		o := op{ID: uuid(), Target: uuid(), Kind: "account", Data: data{Label: "Synthetic carried bank", Date: day}}
		f.mustBook(workspace, o)
		return o.Target
	}
	manage(source, map[string]any{"Action": "accounts", "Accounts": true})
	manage(target, map[string]any{"Action": "accounts", "Accounts": true})
	bank, safe, joined := account(source, "2851-01-01"), account(source, "2851-01-01"), account(target, "2852-01-01")
	books := []op{}
	for _, kind := range []string{"opening", "actual"} {
		for id, cents := range map[string]int64{bank: 10000, safe: 5000} {
			day := map[string]string{"opening": "2851-01-01", "actual": "2851-12-31"}[kind]
			o := balanceEntry(kind, day, cents)
			o.Data.Account = id
			books = append(books, o)
		}
	}
	f.mustBook(source, books...)
	closeSource := func() {
		t.Helper()
		if _, err := f.request(t.Context(), a.syncEvent, "/api/online?event="+source, request{Action: "Abschluss"}); err != nil {
			t.Fatal(err)
		}
	}
	closeSource()
	lines := manage(target, map[string]any{"Action": "year-carry"}).([]yearCarryLine)
	manage(target, map[string]any{"Action": "year-carry", "Target": source, "Stamp": lines[0].Stamp, "AccountMap": map[string]string{bank: joined, safe: joined}})
	id := f.value("SELECT id FROM entries WHERE event=$1 AND kind='opening' AND data->>'Amount'='15000'", target)
	manage(source, map[string]any{"Action": "reopen", "Reason": "Synthetic late receipt"})
	for _, o := range books {
		o.ID, o.Base, o.Data.Amount, o.Data.Note = uuid(), 1, amount(*o.Data.Amount+1000), "Synthetic recount"
		f.mustBook(source, o)
	}
	closeSource()
	for revision, c := range []struct {
		cents int64
		stamp string
	}{{15000, "1"}, {17000, "2"}, {16500, ""}} {
		o := balanceEntry("opening", "2852-01-01", c.cents)
		o.Target, o.Base, o.Data.Account, o.Data.Note = id, int64(revision+1), joined, "Synthetic correction"
		f.mustBook(target, o)
		if got := f.value("SELECT coalesce(data->'Fields'->>'yearStamp','') FROM entries WHERE event=$1 AND id=$2", target, id); got != c.stamp {
			t.Fatalf("%d cents: closing %q, want %q", c.cents, got, c.stamp)
		}
	}
}
