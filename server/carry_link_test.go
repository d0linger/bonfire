package main

import (
	"errors"
	"slices"
	"strconv"
	"strings"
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
// is edited, whatever the amount, so that a difference is noticed. Saving it
// reviews it against the closing in force; only the edit itself ends the link.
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
	edit := func(cents int64, fields map[string]string) {
		t.Helper()
		o := balanceEntry("opening", "2842-01-01", cents)
		o.Target, o.Base, o.Data.Note, o.Data.Fields = id, revision, "Synthetic correction", fields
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
		return validateCarry(t.Context(), tx, target, false, f.entriesOf(target))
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
	edit(10000, nil)
	expect("changed description", source+"@1", true)

	// Closed again with the same balance, the opening is reviewed once.
	reopenSource()
	edit(10000, nil)
	expect("edited while the prior year is open", source+"@1", false)
	closeSource()
	expect("prior year closed again", source+"@1", false)
	edit(10000, nil)
	expect("reviewed against the new closing", source+"@2", true)

	// Closed again with another balance, only that balance passes. So does no
	// amount the closing showed before it was replaced once more.
	reopenSource()
	recount(1, 12000)
	closeSource()
	edit(10000, nil)
	expect("old balance kept", source+"@3", false)
	edit(12000, nil)
	expect("new balance taken over", source+"@3", true)
	edit(11500, nil)
	expect("another amount", source+"@3", false)

	// Unlinked, the opening is one entered by hand.
	edit(11500, map[string]string{unlinkClosing: "ja"})
	expect("own amount", "@", true)
	if got := f.value("SELECT coalesce(data->'Fields' ? $3,false)::text FROM entries WHERE event=$1 AND id=$2", target, id, unlinkClosing); got != "false" {
		t.Fatal("the entry keeps the request to unlink it")
	}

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
	// A device's queued carry becomes a conflict there, so its outbox moves on.
	queued, err := f.owner.Begin(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	stray := balanceEntry("opening", "2844-11-01", 100)
	stray.Data.Fields = map[string]string{"previous": closure.(string)}
	ok, err := preconditions(t.Context(), queued, device{Event: late}, stray)
	if rollback := queued.Rollback(t.Context()); ok || err != nil || rollback != nil {
		t.Fatalf("queued carry without a balance: accepted %t (%v, %v)", ok, err, rollback)
	}
	// One workspace's carry does not use up another's.
	carried := func(day string, cents int64) op {
		o := balanceEntry("opening", day, cents)
		o.Data.Fields = map[string]string{"previous": closure.(string)}
		return o
	}
	f.mustBook(first, carried("2844-02-01", 7000))
	if err := f.book(first, carried("2844-02-01", 7000)); err == nil {
		t.Fatal("a workspace carried its balance twice")
	}
	if err := f.book(second, carried("2844-02-01", 7300)); err == nil {
		t.Fatal("a workspace carried the balances of two")
	}
	f.mustBook(second, carried("2844-02-01", 300))
	f.mustBook(ledger, carried("2844-02-01", 50000))
	if err := f.book(next, carried("2845-01-01", 50000)); err == nil {
		t.Fatal("the cashbook's balance was carried by two cashbooks")
	}
	// Before, an opening could take over another workspace's balance. Such a one
	// stops the closing. By hand it is corrected once the edit unlinks it, with a
	// reason; an edit without that says so and never drops the link.
	guest := f.atomic(a.events, "/api/events", event{Name: "Synthetic guest fair", Year: from.ID, Starts: "2844-02-01", Ends: "2844-02-28"}).(event).ID
	foreign, counted := balanceEntry("opening", "2844-02-01", 7000), balanceEntry("actual", "2844-02-28", 7000)
	f.mustBook(guest, foreign, counted)
	f.value(`UPDATE entries SET data=jsonb_set(data,'{Fields}',jsonb_build_object('previous',$3::text)) WHERE event=$1 AND id=$2 RETURNING id`, guest, foreign.Target, closure.(string))
	corrected := func(workspace, id string, cents int64, note, unlink string) error {
		o := balanceEntry("opening", "2844-02-01", cents)
		o.Target, o.Base, o.Data.Note, o.Data.Fields = id, 1, note, map[string]string{unlinkClosing: unlink}
		return f.book(workspace, o)
	}
	own := f.value("SELECT id FROM entries WHERE event=$1 AND kind='opening' AND data->'Fields'->>'previous'=$2", first, closure.(string))
	for workspace, id := range map[string]string{first: own, guest: foreign.Target} {
		if err := corrected(workspace, id, 7000, "Synthetic correction", ""); err == nil || !strings.Contains(err.Error(), "is linked to the period closing") {
			t.Fatalf("an edit dropped the closing an opening was carried from: %v", err)
		}
	}
	// The next period checks each workspace's opening against its own balance.
	following := balanceEntry("period", "2844-02-01", 0)
	following.Data.To = "2844-02-28"
	f.mustBook(ledger, following)
	for workspace, cents := range map[string]int64{ledger: 50000, first: 7000, second: 300} {
		f.mustBook(workspace, balanceEntry("actual", "2844-02-28", cents))
	}
	if _, err := manage(ledger, "period-close", following.Target); !errors.As(err, &refused) {
		t.Fatalf("a period closed over another workspace's balance: %v", err)
	}
	if err := corrected(guest, foreign.Target, 0, "", "ja"); err == nil {
		t.Fatal("a carried opening was corrected without a reason")
	}
	if err := corrected(guest, foreign.Target, 0, "Synthetic correction", "ja"); err != nil {
		t.Fatalf("an opening with another workspace's balance cannot be corrected: %v", err)
	}
	// As after every late correction, the balance is counted again.
	counted.ID, counted.Base, counted.Data.Amount, counted.Data.Note = uuid(), 1, amount(0), "Synthetic recount"
	f.mustBook(guest, counted)
	if _, err := manage(ledger, "period-close", following.Target); err != nil {
		t.Fatal(err)
	}
}

// accountCarry is a cashbook with account assignment, closed with a balance on
// each account, and the next year's cashbook that carries them.
type accountCarry struct {
	*transactionFixture
	source, target string
	bank, safe     string
	books          []op
}

func (f *transactionFixture) accountCarry(first, second string) *accountCarry {
	f.t.Helper()
	c := &accountCarry{transactionFixture: f}
	_, _, c.source, c.target = f.carryLedgers(first, second)
	c.manage(c.source, map[string]any{"Action": "accounts", "Accounts": true})
	c.manage(c.target, map[string]any{"Action": "accounts", "Accounts": true})
	c.bank, c.safe = c.account(c.source, first), c.account(c.source, first)
	for _, kind := range []string{"opening", "actual"} {
		for _, id := range []string{c.bank, c.safe} {
			o := balanceEntry(kind, first+map[string]string{"opening": "-01-01", "actual": "-12-31"}[kind], 0)
			o.Data.Account = id
			c.books = append(c.books, o)
		}
	}
	return c
}

func (c *accountCarry) manage(workspace string, body map[string]any) any {
	c.t.Helper()
	c.event = workspace
	out, err := c.request(c.t.Context(), c.app.manage, "/api/manage", body)
	if err != nil {
		c.t.Fatal(err)
	}
	return out
}

func (c *accountCarry) account(workspace, year string) string {
	c.t.Helper()
	o := op{ID: uuid(), Target: uuid(), Kind: "account", Data: data{Label: "Synthetic carried bank", Date: year + "-01-01"}}
	c.mustBook(workspace, o)
	return o.Target
}

// closeWith closes the prior year with these balances, again after the first time.
func (c *accountCarry) closeWith(version, bank, safe int64) {
	c.t.Helper()
	if version > 1 {
		c.manage(c.source, map[string]any{"Action": "reopen", "Reason": "Synthetic late receipt"})
	}
	for _, o := range c.books {
		o.ID, o.Base, o.Data.Amount, o.Data.Note = uuid(), version-1, amount(map[string]int64{c.bank: bank, c.safe: safe}[o.Data.Account]), "Synthetic recount"
		c.mustBook(c.source, o)
	}
	if _, err := c.request(c.t.Context(), c.app.syncEvent, "/api/online?event="+c.source, request{Action: "Abschluss"}); err != nil {
		c.t.Fatal(err)
	}
}

func (c *accountCarry) carry(accounts map[string]string) {
	c.t.Helper()
	lines := c.manage(c.target, map[string]any{"Action": "year-carry"}).([]yearCarryLine)
	c.manage(c.target, map[string]any{"Action": "year-carry", "Target": c.source, "Stamp": lines[0].Stamp, "AccountMap": accounts})
}

// edited saves an account's opening with an amount and gives the version of
// the closing it is linked to then.
func (c *accountCarry) edited(account string, cents int64) string {
	c.t.Helper()
	return c.saved(account, cents, nil)
}

func (c *accountCarry) saved(account string, cents int64, fields map[string]string) string {
	c.t.Helper()
	const where = " FROM entries WHERE event=$1 AND kind='opening' AND data->>'Account'=$2"
	o := balanceEntry("opening", c.value("SELECT data->>'Date'"+where, c.target, account), cents)
	revision, err := strconv.ParseInt(c.value("SELECT revision::text"+where, c.target, account), 10, 64)
	if err != nil {
		c.t.Fatal(err)
	}
	o.Target, o.Base, o.Data.Account, o.Data.Note = c.value("SELECT id"+where, c.target, account), revision, account, "Synthetic correction"
	o.Data.Fields = fields
	c.mustBook(c.target, o)
	return c.value("SELECT coalesce(data->'Fields'->>'yearStamp','')"+where, c.target, account)
}

// stops checks whether the target's carried openings keep it from closing.
func (c *accountCarry) stops(step string, want bool) {
	c.t.Helper()
	tx, err := c.owner.Begin(c.t.Context())
	if err != nil {
		c.t.Fatal(err)
	}
	var accounts bool
	if err = tx.QueryRow(c.t.Context(), "SELECT accounts FROM events WHERE id=$1", c.target).Scan(&accounts); err != nil {
		c.t.Fatal(err)
	}
	err = validateCarry(c.t.Context(), tx, c.target, accounts, c.entriesOf(c.target))
	if rollback := tx.Rollback(c.t.Context()); rollback != nil {
		c.t.Fatal(rollback)
	}
	if (err != nil) != want {
		c.t.Fatalf("%s: carried balances refused %t (%v), want %t", step, err != nil, err, want)
	}
}

func (c *accountCarry) expect(step, got, want string) {
	c.t.Helper()
	if got != want {
		c.t.Fatalf("%s: linked to closing %q, want %q", step, got, want)
	}
}

// With account assignment the openings carried from a closing are reviewed one
// by one and have to add up to it together, also once the assignment is
// switched off. Those to differ are unlinked, all of them.
func TestEditedOpeningWithAccounts(t *testing.T) {
	c := newTxFixture(t).accountCarry("2854", "2855")
	c.closeWith(1, 10000, 5000)
	bank, safe := c.account(c.target, "2855"), c.account(c.target, "2855")
	c.carry(map[string]string{c.bank: bank, c.safe: safe})
	c.stops("carried", false)
	// The safe now holds what the bank account held before.
	c.closeWith(2, 12000, 10000)
	c.stops("closing replaced", true)
	c.expect("old balance", c.edited(bank, 10000), "2")
	c.expect("new balance", c.edited(safe, 10000), "2")
	c.stops("one balance outdated", true)
	c.expect("both new balances", c.edited(bank, 12000), "2")
	c.stops("both new balances", false)
	c.manage(c.target, map[string]any{"Action": "accounts", "Accounts": false})
	c.closeWith(3, 12500, 10000)
	c.expect("reviewed without assignment", c.edited(bank, 12500), "3")
	c.stops("one left to review", true)
	c.expect("unchanged balance", c.edited(safe, 10000), "3")
	c.stops("both reviewed", false)
	own := map[string]string{unlinkClosing: "ja"}
	c.expect("own amount", c.saved(bank, 12400, own), "")
	c.stops("one unlinked", true)
	c.expect("other one", c.saved(safe, 10000, own), "")
	c.stops("both unlinked", false)
}

// A fiscal year added between two others leaves the opening linked to the
// closing it was carried from.
func TestCarriedOpeningAcrossAddedYear(t *testing.T) {
	c := newTxFixture(t).accountCarry("2881", "2883")
	c.manage(c.target, map[string]any{"Action": "accounts", "Accounts": false})
	c.closeWith(1, 10000, 5000)
	c.carry(nil)
	c.atomic(c.app.years, "/api/years", fiscalYear{Name: "Carry link 2882", Starts: "2882-01-01", Ends: "2882-12-31"})
	c.expect("closing unchanged", c.edited("", 15000), "1")
	// The opening's form compares with the source, not with the added year.
	for source, want := range map[string]int{"": 0, c.source: 2, c.target: 0} {
		if lines := c.manage(c.target, map[string]any{"Action": "year-carry", "Target": source}).([]yearCarryLine); len(lines) != want {
			t.Fatalf("closing of source %q: %+v", source, lines)
		}
	}
	c.manage(c.source, map[string]any{"Action": "reopen", "Reason": "Synthetic late receipt"})
	c.expect("prior year open", c.edited("", 15100), "1")
	c.stops("prior year open", true)
	if _, err := c.request(t.Context(), c.app.syncEvent, "/api/online?event="+c.source, request{Action: "Abschluss"}); err != nil {
		t.Fatal(err)
	}
	c.stops("prior year closed again", true)
	c.expect("own amount", c.edited("", 15100), "2")
	c.stops("own amount", true)
	c.expect("closing's amount", c.edited("", 15000), "2")
	c.stops("closing's amount", false)
}

// An account the replaced closing holds in addition is carried by itself once
// the openings carried before are reviewed.
func TestAddedAccountOfReplacedClosing(t *testing.T) {
	c := newTxFixture(t).accountCarry("2885", "2886")
	c.closeWith(1, 10000, 5000)
	bank, safe, added := c.account(c.target, "2886"), c.account(c.target, "2886"), c.account(c.target, "2886")
	c.carry(map[string]string{c.bank: bank, c.safe: safe})
	c.manage(c.source, map[string]any{"Action": "reopen", "Reason": "Synthetic late receipt"})
	late := c.account(c.source, "2885")
	for _, o := range []op{balanceEntry("opening", "2885-01-01", 3000), balanceEntry("actual", "2885-12-31", 3000)} {
		o.Data.Account = late
		c.mustBook(c.source, o)
	}
	if _, err := c.request(t.Context(), c.app.syncEvent, "/api/online?event="+c.source, request{Action: "Abschluss"}); err != nil {
		t.Fatal(err)
	}
	c.stops("closing replaced", true)
	c.expect("first account", c.edited(bank, 10000), "2")
	c.expect("second account", c.edited(safe, 5000), "2")
	c.stops("added account missing", true)
	c.carry(map[string]string{c.bank: bank, c.safe: safe, late: added})
	if got := c.value(`SELECT string_agg(data->>'Amount'||'@'||(data->'Fields'->>'yearStamp'),' ' ORDER BY (data->>'Amount')::bigint)
		FROM entries WHERE event=$1 AND kind='opening'`, c.target); got != "3000@2 5000@2 10000@2" {
		t.Fatalf("carried openings: %s", got)
	}
	c.stops("all carried", false)
}

// Workspaces that each took over the balances of all correct their openings to
// their own, one after the other. Until then nothing else is carried.
func TestCombinedOpeningsAreCorrected(t *testing.T) {
	f := newTxFixture(t)
	t.Run("closing in force", func(t *testing.T) { f.correctCombined(t, "2751", "2752", false) })
	t.Run("closing replaced", func(t *testing.T) { f.correctCombined(t, "2753", "2754", true) })
}

func (f *transactionFixture) correctCombined(t *testing.T, year, next string, replaced bool) {
	from, _, ledger, following := f.carryLedgers(year, next)
	fair := func(name string) string {
		return f.atomic(f.app.events, "/api/events", event{Name: name, Year: from.ID, Starts: from.Starts, Ends: from.Ends}).(event).ID
	}
	first, second := fair("Synthetic fair"), fair("Synthetic market")
	for workspace, cents := range map[string]int64{ledger: 50000, first: 7000, second: 300} {
		f.mustBook(workspace, balanceEntry("opening", year+"-01-01", cents), balanceEntry("actual", year+"-01-31", cents))
	}
	period := balanceEntry("period", year+"-01-01", 0)
	period.Data.To = year + "-01-31"
	f.mustBook(ledger, period)
	var closure any
	closing := func(actions ...string) {
		t.Helper()
		for _, action := range actions {
			f.event = ledger
			var err error
			if closure, err = f.request(t.Context(), f.app.manage, "/api/manage", map[string]string{"Action": action, "Target": period.Target, "Reason": "Synthetic late receipt"}); err != nil {
				t.Fatal(err)
			}
		}
	}
	closing("period-close")
	opened := map[string]op{}
	for workspace, cents := range map[string]int64{ledger: 50000, first: 57300, second: 57300} {
		opened[workspace] = balanceEntry("opening", year+"-02-01", cents)
		f.mustBook(workspace, opened[workspace])
		if workspace != ledger {
			f.value(`UPDATE entries SET data=jsonb_set(data,'{Fields}',jsonb_build_object('previous',$3::text)) WHERE event=$1 AND id=$2 RETURNING id`, workspace, opened[workspace].Target, closure.(string))
		}
	}
	if replaced {
		closing("period-open", "period-close")
	}
	carry := func(workspace string, cents int64) error {
		o := opened[workspace]
		o.ID, o.Base, o.Data.Amount, o.Data.Note = uuid(), 1, amount(cents), "Synthetic correction"
		o.Data.Fields = map[string]string{"previous": closure.(string)}
		return f.book(workspace, o)
	}
	// An opening entered by hand is carried only once both are corrected.
	for _, workspace := range []string{first, second} {
		if refused := (problem{}); !errors.As(carry(ledger, 50000), &refused) || !strings.Contains(refused.Error(), "Synthetic market") {
			t.Fatalf("a balance was carried beside combined openings: %v", refused)
		}
		if err := carry(workspace, 57300); err == nil {
			t.Fatal("a combined opening was saved again")
		}
		if err := carry(workspace, map[string]int64{first: 7000, second: 300}[workspace]); err != nil {
			t.Fatalf("a combined opening cannot be corrected: %v", err)
		}
	}
	if err := carry(ledger, 50000); err != nil {
		t.Fatal(err)
	}
	// Their own balances out of a closing replaced since stop no other carry.
	closing("period-open", "period-close")
	again := opened[ledger]
	again.ID, again.Base, again.Data.Note = uuid(), 2, "Synthetic correction"
	again.Data.Fields = map[string]string{"previous": closure.(string)}
	f.mustBook(ledger, again)
	// The cashbook keeps what it carried once that closing is replaced as well.
	closing("period-open", "period-close")
	again = balanceEntry("opening", next+"-01-01", 50000)
	again.Data.Fields = map[string]string{"previous": closure.(string)}
	if err := f.book(following, again); err == nil {
		t.Fatal("the next cashbook carried the same balance out of the closing that replaced it")
	}
}

// A balance carried over from the closed fiscal year is not carried again out of
// a period closing that ends with it: not into the same cashbook, on whatever
// day, nor into the one after. No closing comes beside an opening of the same
// day either. A second opening could not be removed again.
func TestPeriodCarryAfterYearCarry(t *testing.T) {
	f := newTxFixture(t)
	from, to, ledger, next := f.carryLedgers("2755", "2756")
	f.mustBook(ledger, balanceEntry("opening", from.Starts, 50000), balanceEntry("actual", from.Ends, 50000))
	period := balanceEntry("period", from.Starts, 0)
	period.Data.To = from.Ends
	f.mustBook(ledger, period)
	manage := func(workspace string, body map[string]string) any {
		t.Helper()
		f.event = workspace
		out, err := f.request(t.Context(), f.app.manage, "/api/manage", body)
		if err != nil {
			t.Fatal(err)
		}
		return out
	}
	closure := manage(ledger, map[string]string{"Action": "period-close", "Target": period.Target}).(string)
	if _, err := f.request(t.Context(), f.app.syncEvent, "/api/online?event="+ledger, request{Action: "Geschäftsjahr abschließen"}); err != nil {
		t.Fatal(err)
	}
	later := f.atomic(f.app.years, "/api/years", fiscalYear{Name: "Carry link 2757", Starts: "2757-01-01", Ends: "2757-12-31"}).(fiscalYear)
	last := f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", later.ID)
	carry := func(workspace, day, refusal string) {
		t.Helper()
		o := balanceEntry("opening", day, 50000)
		o.Data.Fields = map[string]string{"previous": closure}
		if err := f.book(workspace, o); err == nil || !strings.Contains(err.Error(), refusal) {
			t.Errorf("a second opening on %s: %v", day, err)
		}
	}
	f.mustBook(last, balanceEntry("opening", later.Starts, 100))
	carry(last, later.Starts, "An opening balance already exists")
	line := manage(next, map[string]string{"Action": "year-carry"}).([]yearCarryLine)[0]
	manage(next, map[string]string{"Action": "year-carry", "Target": line.Source, "Stamp": line.Stamp})
	for day, workspace := range map[string]string{to.Starts: next, "2756-02-01": next, "2757-02-01": last} {
		carry(workspace, day, "This balance has already been carried forward")
	}
}

// Before, an opening could take over the balances of all workspaces together.
// Until such a one is corrected, no workspace carries its own out of a closing
// of that day, or the money would be counted twice: neither once the closing
// it names was replaced nor once the fiscal year was closed instead.
func TestCarryWaitsForCombinedOpening(t *testing.T) {
	f := newTxFixture(t)
	from, to, ledger, next := f.carryLedgers("2888", "2889")
	event := func(name string, y fiscalYear) string {
		return f.atomic(f.app.events, "/api/events", event{Name: name, Year: y.ID, Starts: y.Starts, Ends: y.Ends}).(event).ID
	}
	fair, guest := event("Synthetic fair", from), event("Synthetic guest fair", to)
	for workspace, cents := range map[string]int64{ledger: 50000, fair: 7000} {
		f.mustBook(workspace, balanceEntry("opening", from.Starts, cents), balanceEntry("actual", from.Ends, cents))
	}
	period := balanceEntry("period", from.Starts, 0)
	period.Data.To = from.Ends
	f.mustBook(ledger, period)
	try := func(workspace string, body map[string]string) (any, error) {
		f.event = workspace
		return f.request(t.Context(), f.app.manage, "/api/manage", body)
	}
	manage := func(workspace string, body map[string]string) any {
		t.Helper()
		out, err := try(workspace, body)
		if err != nil {
			t.Fatal(err)
		}
		return out
	}
	closing := func(action string) string {
		t.Helper()
		id, _ := manage(ledger, map[string]string{"Action": action, "Target": period.Target, "Reason": "Synthetic late receipt"}).(string)
		return id
	}
	closure := closing("period-close")
	combined := balanceEntry("opening", to.Starts, 57000)
	f.mustBook(guest, combined)
	f.value(`UPDATE entries SET data=jsonb_set(data,'{Fields}',jsonb_build_object('previous',$3::text)) WHERE event=$1 AND id=$2 RETURNING id`, guest, combined.Target, closure)
	carryYear := func() error {
		t.Helper()
		lines := manage(next, map[string]string{"Action": "year-carry"}).([]yearCarryLine)
		stamp := lines[slices.IndexFunc(lines, func(l yearCarryLine) bool { return l.Source == ledger })].Stamp
		_, err := try(next, map[string]string{"Action": "year-carry", "Target": ledger, "Stamp": stamp})
		return err
	}
	waits := func(step string, err error) {
		t.Helper()
		if refused := (problem{}); !errors.As(err, &refused) || !strings.Contains(refused.Error(), "Synthetic guest fair") {
			t.Errorf("%s: carry beside a combined opening: %v", step, err)
		}
	}
	carryPeriod := func() error {
		own := balanceEntry("opening", to.Starts, 50000)
		own.Data.Fields = map[string]string{"previous": closure}
		return f.book(next, own)
	}
	waits("year", carryYear())
	waits("period", carryPeriod())
	closing("period-open")
	closure = closing("period-close")
	waits("year, closing replaced", carryYear())
	waits("period, closing replaced", carryPeriod())
	closing("period-open")
	for _, close := range []struct{ workspace, action string }{{fair, "Abschluss"}, {ledger, "Geschäftsjahr abschließen"}} {
		if _, err := f.request(t.Context(), f.app.syncEvent, "/api/online?event="+close.workspace, request{Action: close.action}); err != nil {
			t.Fatal(err)
		}
	}
	waits("year closed instead", carryYear())
	combined.ID, combined.Base, combined.Data.Amount, combined.Data.Note = uuid(), 1, amount(0), "Synthetic correction"
	combined.Data.Fields = map[string]string{unlinkClosing: "ja"}
	f.mustBook(guest, combined)
	if err := carryYear(); err != nil {
		t.Fatalf("carry after the correction: %v", err)
	}
}

// A period closing that is replaced by one without the workspace's balance
// leaves nothing to carry. The opening is then corrected by hand.
func TestCarriedOpeningOfReplacedClosing(t *testing.T) {
	f := newTxFixture(t)
	from, _, ledger, _ := f.carryLedgers("2857", "2858")
	fair := f.atomic(f.app.events, "/api/events", event{Name: "Synthetic fair", Year: from.ID, Starts: "2857-01-01", Ends: "2857-12-31"}).(event).ID
	first, last := balanceEntry("opening", "2857-01-01", 7000), balanceEntry("actual", "2857-01-31", 7000)
	f.mustBook(fair, first, last)
	f.mustBook(ledger, balanceEntry("opening", "2857-01-01", 50000), balanceEntry("actual", "2857-01-31", 50000))
	period := balanceEntry("period", "2857-01-01", 0)
	period.Data.To = "2857-01-31"
	f.mustBook(ledger, period)
	manage := func(action string) any {
		t.Helper()
		f.event = ledger
		out, err := f.request(t.Context(), f.app.manage, "/api/manage", map[string]string{"Action": action, "Target": period.Target, "Reason": "Synthetic late receipt"})
		if err != nil {
			t.Fatal(err)
		}
		return out
	}
	carried := balanceEntry("opening", "2857-02-01", 7000)
	carried.Data.Fields = map[string]string{"previous": manage("period-close").(string)}
	f.mustBook(fair, carried)
	byHand := carried
	byHand.Base, byHand.Data.Fields, byHand.Data.Note = 1, nil, "Synthetic correction"
	refused := func(step string) {
		t.Helper()
		byHand.ID = uuid()
		if err := f.book(fair, byHand); err == nil || !strings.Contains(err.Error(), "is linked to the period closing") {
			t.Fatalf("%s: the carried opening dropped its source: %v", step, err)
		}
	}
	refused("closed")
	manage("period-open")
	refused("open")
	for _, o := range []op{first, last} {
		o.ID, o.Base, o.Data.Note = uuid(), 1, "Synthetic correction"
		o.Data.Date = map[string]string{"opening": "2857-03-01", "actual": "2857-03-31"}[o.Kind]
		f.mustBook(fair, o)
	}
	manage("period-close")
	refused("replaced")
	byHand.ID, byHand.Data.Fields = uuid(), map[string]string{unlinkClosing: "ja"}
	if err := f.book(fair, byHand); err != nil {
		t.Fatalf("an opening without a balance in the closing in force cannot be unlinked: %v", err)
	}
	if got := f.value("SELECT coalesce(data->'Fields' ?| ARRAY['previous',$3],false)::text FROM entries WHERE event=$1 AND id=$2", fair, carried.Target, unlinkClosing); got != "false" {
		t.Error("an unlinked opening still names its closing or the choice to unlink it")
	}
}

// A cashbook without account assignment takes over the whole closing, also of
// one that has accounts. Its opening is compared with that total.
func TestYearCarryWithoutAccounts(t *testing.T) {
	c := newTxFixture(t).accountCarry("2861", "2862")
	c.manage(c.target, map[string]any{"Action": "accounts", "Accounts": false})
	c.closeWith(1, 10000, 5000)
	c.carry(nil)
	c.closeWith(2, 11000, 5000)
	c.expect("old total", c.edited("", 15000), "2")
	c.stops("old total", true)
	c.expect("new total", c.edited("", 16000), "2")
	c.stops("new total", false)
	c.manage(c.source, map[string]any{"Action": "reopen", "Reason": "Synthetic late receipt"})
	c.expect("expected total while the prior year is open", c.edited("", 16500), "2")
	c.stops("prior year open", true)
}

// Records keep their account when account assignment is switched off. What was
// carried from such a closing still belongs to it.
func TestCarriedOpeningWithoutAccountAssignment(t *testing.T) {
	c := newTxFixture(t).accountCarry("2864", "2865")
	book := func(kind, day, source string) string {
		o := balanceEntry(kind, day, 4000)
		o.Data.Account = c.bank
		if source != "" {
			o.Data.Fields = map[string]string{"previous": source}
		}
		if err := c.book(c.source, o); err != nil {
			t.Fatal(err)
		}
		return o.Target
	}
	closed := func(start, end string) (string, error) {
		period := balanceEntry("period", start, 0)
		period.Data.To = end
		c.mustBook(c.source, period)
		c.event = c.source
		out, err := c.request(t.Context(), c.app.manage, "/api/manage", map[string]string{"Action": "period-close", "Target": period.Target})
		id, _ := out.(string)
		return id, err
	}
	book("opening", "2864-01-01", "")
	book("actual", "2864-01-31", "")
	c.manage(c.source, map[string]any{"Action": "accounts", "Accounts": false})
	source, err := closed("2864-01-01", "2864-01-31")
	if err != nil {
		t.Fatal(err)
	}
	carried := book("opening", "2864-02-01", source)
	byHand := balanceEntry("opening", "2864-02-01", 4000)
	byHand.Target, byHand.Base, byHand.Data.Account, byHand.Data.Note = carried, 1, c.bank, "Synthetic correction"
	if err := c.book(c.source, byHand); err == nil {
		t.Fatal("an opening dropped the closing that holds its balance")
	}
	book("actual", "2864-02-28", "")
	if _, err := closed("2864-02-01", "2864-02-28"); err != nil {
		t.Fatalf("a carried opening that names its account blocks the closing: %v", err)
	}
}
