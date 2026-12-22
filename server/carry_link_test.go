package main

import (
	"encoding/json"
	"errors"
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
	// stops the closing, and is corrected by hand with a reason; one whose own
	// balance the closing holds keeps its source.
	guest := f.atomic(a.events, "/api/events", event{Name: "Synthetic guest fair", Year: from.ID, Starts: "2844-02-01", Ends: "2844-02-28"}).(event).ID
	foreign, counted := balanceEntry("opening", "2844-02-01", 7000), balanceEntry("actual", "2844-02-28", 7000)
	f.mustBook(guest, foreign, counted)
	f.value(`UPDATE entries SET data=jsonb_set(data,'{Fields}',jsonb_build_object('previous',$3::text)) WHERE event=$1 AND id=$2 RETURNING id`, guest, foreign.Target, closure.(string))
	corrected := func(workspace, id string, cents int64, note string) error {
		o := balanceEntry("opening", "2844-02-01", cents)
		o.Target, o.Base, o.Data.Note = id, 1, note
		return f.book(workspace, o)
	}
	own := f.value("SELECT id FROM entries WHERE event=$1 AND kind='opening' AND data->'Fields'->>'previous'=$2", first, closure.(string))
	if err := corrected(first, own, 7000, "Synthetic correction"); err == nil {
		t.Fatal("an opening dropped the closing that holds its balance")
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
	if err := corrected(guest, foreign.Target, 0, ""); err == nil {
		t.Fatal("a carried opening was corrected without a reason")
	}
	if err := corrected(guest, foreign.Target, 0, "Synthetic correction"); err != nil {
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
	const where = " FROM entries WHERE event=$1 AND kind='opening' AND data->>'Account'=$2"
	o := balanceEntry("opening", c.value("SELECT data->>'Date'"+where, c.target, account), cents)
	revision, err := strconv.ParseInt(c.value("SELECT revision::text"+where, c.target, account), 10, 64)
	if err != nil {
		c.t.Fatal(err)
	}
	o.Target, o.Base, o.Data.Account, o.Data.Note = c.value("SELECT id"+where, c.target, account), revision, account, "Synthetic correction"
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
	err = validateCarry(c.t.Context(), tx, c.target, c.entriesOf(c.target))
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

// With account assignment several of last year's accounts may be carried into
// one. Its opening is reviewed against their sum.
func TestEditedOpeningOfJoinedAccounts(t *testing.T) {
	c := newTxFixture(t).accountCarry("2851", "2852")
	c.closeWith(1, 10000, 5000)
	joined := c.account(c.target, "2852")
	c.carry(map[string]string{c.bank: joined, c.safe: joined})
	c.closeWith(2, 11000, 6000)
	c.expect("old sum", c.edited(joined, 15000), "1")
	c.expect("new sum", c.edited(joined, 17000), "2")
	c.expect("own amount", c.edited(joined, 16500), "")
}

// An opening is reviewed against the account it was carried from: the same
// amount on another account of the closing says nothing about it.
func TestEditedOpeningOfItsOwnAccount(t *testing.T) {
	c := newTxFixture(t).accountCarry("2854", "2855")
	c.closeWith(1, 10000, 5000)
	bank, safe := c.account(c.target, "2855"), c.account(c.target, "2855")
	c.carry(map[string]string{c.bank: bank, c.safe: safe})
	c.closeWith(2, 12000, 10000)
	c.expect("the other account's new balance", c.edited(bank, 10000), "1")
	c.expect("the second account's own balance", c.edited(safe, 10000), "2")
	c.expect("still the other account's balance", c.edited(bank, 10000), "1")
	c.expect("its own new balance", c.edited(bank, 12000), "2")
	// An opening carried before its accounts were recorded cannot be compared
	// with them, nor can one whose account the closing no longer has. Unchanged,
	// both keep a link that is current. Once the closing is replaced, reviewing
	// one makes it an entry of its own.
	for account, list := range map[string]any{bank: nil, safe: `["gone"]`} {
		if _, err := c.owner.Exec(t.Context(), `UPDATE entries SET data=CASE WHEN $3::text IS NULL THEN data #- '{Fields,yearAccounts}'
			ELSE jsonb_set(data,'{Fields,yearAccounts}',to_jsonb($3::text)) END WHERE event=$1 AND kind='opening' AND data->>'Account'=$2`, c.target, account, list); err != nil {
			t.Fatal(err)
		}
	}
	c.expect("accounts unknown", c.edited(bank, 12000), "2")
	c.expect("account gone", c.edited(safe, 10000), "2")
	c.stops("nothing replaced", false)
	c.closeWith(3, 12500, 10000)
	c.stops("closing replaced", true)
	c.expect("accounts unknown, corrected", c.edited(bank, 12500), "")
	c.stops("one left to review", true)
	c.expect("account gone, reviewed", c.edited(safe, 10000), "")
	c.stops("all reviewed", false)
}

// A fiscal year added between two others does not tie the later one to a
// closing it can no longer be compared with.
func TestCarriedOpeningAcrossAddedYear(t *testing.T) {
	c := newTxFixture(t).accountCarry("2881", "2883")
	c.manage(c.target, map[string]any{"Action": "accounts", "Accounts": false})
	c.closeWith(1, 10000, 5000)
	c.carry(nil)
	c.atomic(c.app.years, "/api/years", fiscalYear{Name: "Carry link 2882", Starts: "2882-01-01", Ends: "2882-12-31"})
	c.expect("closing unchanged", c.edited("", 15000), "1")
	c.manage(c.source, map[string]any{"Action": "reopen", "Reason": "Synthetic late receipt"})
	c.expect("prior year open", c.edited("", 15100), "1")
	c.stops("prior year open", true)
	if _, err := c.request(t.Context(), c.app.syncEvent, "/api/online?event="+c.source, request{Action: "Abschluss"}); err != nil {
		t.Fatal(err)
	}
	c.stops("prior year closed again", true)
	c.expect("reviewed", c.edited("", 15100), "")
	c.stops("reviewed", false)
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
	for kind, day := range map[string]string{"opening": "2885-01-01", "actual": "2885-12-31"} {
		o := balanceEntry(kind, day, 3000)
		o.Data.Account = late
		c.mustBook(c.source, o)
	}
	if _, err := c.request(t.Context(), c.app.syncEvent, "/api/online?event="+c.source, request{Action: "Abschluss"}); err != nil {
		t.Fatal(err)
	}
	c.stops("closing replaced", true)
	c.expect("first account", c.edited(bank, 10000), "2")
	c.expect("second account", c.edited(safe, 5000), "2")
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
	from, _, ledger, _ := f.carryLedgers("2751", "2752")
	fair := func(name string) string {
		return f.atomic(f.app.events, "/api/events", event{Name: name, Year: from.ID, Starts: from.Starts, Ends: from.Ends}).(event).ID
	}
	first, second := fair("Synthetic fair"), fair("Synthetic market")
	for workspace, cents := range map[string]int64{ledger: 50000, first: 7000, second: 300} {
		f.mustBook(workspace, balanceEntry("opening", "2751-01-01", cents), balanceEntry("actual", "2751-01-31", cents))
	}
	period := balanceEntry("period", "2751-01-01", 0)
	period.Data.To = "2751-01-31"
	f.mustBook(ledger, period)
	f.event = ledger
	closure, err := f.request(t.Context(), f.app.manage, "/api/manage", map[string]string{"Action": "period-close", "Target": period.Target})
	if err != nil {
		t.Fatal(err)
	}
	opened := map[string]op{}
	for workspace, cents := range map[string]int64{ledger: 50000, first: 57300, second: 57300} {
		opened[workspace] = balanceEntry("opening", "2751-02-01", cents)
		f.mustBook(workspace, opened[workspace])
		if workspace != ledger {
			f.value(`UPDATE entries SET data=jsonb_set(data,'{Fields}',jsonb_build_object('previous',$3::text)) WHERE event=$1 AND id=$2 RETURNING id`, workspace, opened[workspace].Target, closure.(string))
		}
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
}

// Before, an opening could take over the balances of all workspaces together.
// Until such a one is corrected, no workspace carries its own out of that
// closing, or the money would be counted twice.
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
	manage := func(workspace string, body map[string]string) (any, error) {
		f.event = workspace
		return f.request(t.Context(), f.app.manage, "/api/manage", body)
	}
	closure, err := manage(ledger, map[string]string{"Action": "period-close", "Target": period.Target})
	if err != nil {
		t.Fatal(err)
	}
	combined := balanceEntry("opening", to.Starts, 57000)
	f.mustBook(guest, combined)
	f.value(`UPDATE entries SET data=jsonb_set(data,'{Fields}',jsonb_build_object('previous',$3::text)) WHERE event=$1 AND id=$2 RETURNING id`, guest, combined.Target, closure.(string))
	lines, err := manage(next, map[string]string{"Action": "year-carry"})
	if err != nil {
		t.Fatal(err)
	}
	carryYear := func() error {
		_, err := manage(next, map[string]string{"Action": "year-carry", "Target": ledger, "Stamp": lines.([]yearCarryLine)[0].Stamp})
		return err
	}
	own := balanceEntry("opening", to.Starts, 50000)
	own.Data.Fields = map[string]string{"previous": closure.(string)}
	for name, err := range map[string]error{"year": carryYear(), "period": f.book(next, own)} {
		if refused := (problem{}); !errors.As(err, &refused) || !strings.Contains(refused.Error(), "Synthetic guest fair") {
			t.Errorf("%s carry beside a combined opening: %v", name, err)
		}
	}
	combined.ID, combined.Base, combined.Data.Amount, combined.Data.Note = uuid(), 1, amount(0), "Synthetic correction"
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
		if err := f.book(fair, byHand); err == nil {
			t.Fatalf("%s: the carried opening dropped its source", step)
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
	byHand.ID = uuid()
	if err := f.book(fair, byHand); err != nil {
		t.Fatalf("an opening without a balance in the closing in force cannot be corrected: %v", err)
	}
}

// The carry lists as many accounts as were joined; a client's fields stay short.
func TestLongSourceAccountList(t *testing.T) {
	accounts := make([]string, 250)
	for i := range accounts {
		accounts[i] = uuid()
	}
	list, err := json.Marshal(accounts)
	if err != nil {
		t.Fatal(err)
	}
	o := balanceEntry("opening", "2026-01-01", 100)
	o.Seq = 1
	o.Data.Fields = map[string]string{"yearAccounts": string(list)}
	if err := validate(o, false); err == nil {
		t.Fatal("a client sent an oversized field")
	}
	o.yearCarry = true
	if err := validate(o, false); err != nil {
		t.Fatalf("the carry's account list is refused: %v", err)
	}
	o.Data.Fields["other"] = string(list)
	if err := validate(o, false); err == nil {
		t.Fatal("the carry lifted the limit of another field")
	}
}

func TestCarriedBalance(t *testing.T) {
	lines := []yearCarryLine{{Account: "a", Amount: 100}, {Account: "b", Amount: 20}, {Amount: 3}}
	for _, c := range []struct {
		name, recorded string
		lines          []yearCarryLine
		want           int64
		known          bool
	}{
		{"one account", `["b"]`, lines, 20, true},
		{"joined accounts", `["a","b"]`, lines, 120, true},
		{"no account of a closing with accounts", `[""]`, lines, 3, true},
		{"no account, closed with accounts later", `[""]`, lines[:2], 120, true},
		{"the whole closing", `[]`, lines, 123, true},
		{"account no longer in the closing", `["c"]`, lines, 0, false},
		{"carried before accounts were recorded", "", lines, 0, false},
		{"prior year open", `[]`, nil, 0, false},
	} {
		got, known, err := carriedBalance(c.lines, c.recorded)
		if err != nil || got != c.want || known != c.known {
			t.Errorf("%s: %d (%t, %v), want %d (%t)", c.name, got, known, err, c.want, c.known)
		}
	}
}

// A cashbook without account assignment takes over the whole closing. It lists
// no accounts, so that their number has no limit.
func TestYearCarryWithoutAccounts(t *testing.T) {
	c := newTxFixture(t).accountCarry("2861", "2862")
	c.manage(c.target, map[string]any{"Action": "accounts", "Accounts": false})
	c.closeWith(1, 10000, 5000)
	c.carry(nil)
	if got := c.value("SELECT data->'Fields'->>'yearAccounts' FROM entries WHERE event=$1 AND kind='opening'", c.target); got != "[]" {
		t.Fatalf("the opening lists accounts: %s", got)
	}
	c.closeWith(2, 11000, 5000)
	c.expect("old total", c.edited("", 15000), "1")
	c.expect("new total", c.edited("", 16000), "2")
	// Carried before the list existed, it stands for the whole closing as well.
	if _, err := c.owner.Exec(t.Context(), "UPDATE entries SET data=data #- '{Fields,yearAccounts}' WHERE event=$1 AND kind='opening'", c.target); err != nil {
		t.Fatal(err)
	}
	c.closeWith(3, 11000, 6000)
	c.expect("old total without a list", c.edited("", 16000), "2")
	c.expect("new total without a list", c.edited("", 17000), "3")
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
