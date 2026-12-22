package main

import (
	"slices"
	"testing"
)

// Correcting an opening count keeps its place among the day's movements: it
// says better what was there before them. A corrected closing count is a new
// look at the cash and takes in what was moved until then.
func TestCorrectedCountsAndSameDayMovements(t *testing.T) {
	f := newTxFixture(t)
	const day = "2847-05-01"
	year := f.atomic(f.app.years, "/api/years", fiscalYear{Name: "Count corrections", Starts: "2847-01-01", Ends: "2847-12-31"}).(fiscalYear)
	fair := f.atomic(f.app.events, "/api/events", event{Name: "Synthetic count fair", Year: year.ID, Starts: day, Ends: day}).(event).ID
	till := op{ID: uuid(), Target: uuid(), Kind: "wallet", Data: data{Label: "Synthetic till", Date: day}}
	count := func(phase string, cents int64) op {
		o := balanceEntry("count", day, cents)
		o.Target = countKey("count", till.Target, phase)
		o.Data.Wallet, o.Data.Phase, o.Data.Fields = till.Target, phase, map[string]string{"countMode": "amount"}
		return o
	}
	supply := func(cents int64) op {
		o := balanceEntry("supply", day, cents)
		o.Data.Account, o.Data.To, o.Data.Wallet = "Hauptkassa", till.Target, till.Target
		return o
	}
	takings := func() int64 {
		t.Helper()
		n, ok := walletRevenue(f.entriesOf(fair), till.Target)
		if !ok {
			t.Fatal("the takings are unknown")
		}
		return n
	}
	correct := func(o op, cents int64) {
		t.Helper()
		o.ID, o.Base, o.Data.Amount, o.Data.Note = uuid(), 1, amount(cents), "Synthetic recount"
		f.mustBook(fair, o)
	}
	opening, closing := count("Anfang", 10000), count("Ende", 40000)
	f.mustBook(fair, till, opening, supply(10000), closing)
	if got := takings(); got != 20000 {
		t.Fatalf("takings %d", got)
	}
	correct(opening, 11000)
	if got := takings(); got != 19000 {
		t.Fatalf("takings after a corrected opening count %d, want 19000", got)
	}
	f.mustBook(fair, supply(5000))
	if got := takings(); got != 19000 {
		t.Fatalf("a top-up after the closing count changed the takings to %d", got)
	}
	correct(closing, 45000)
	if got := takings(); got != 19000 {
		t.Fatalf("takings after a new closing count %d, want 19000", got)
	}
}

// With account assignment a booking names the wallet as its account and
// carries no payment method for a reimbursement or a fee.
func TestWalletPaymentsNamedByAccount(t *testing.T) {
	day := "2026-07-01"
	rows := func(kind, method string, pooled bool) []row {
		start := row{Kind: "count", Data: data{Wallet: "w", Phase: "Anfang", Date: day, PostingOrder: 1, Amount: amount(10000)}}
		paid := row{ID: "x", Kind: kind, Data: data{Account: "w", Method: method, Date: day, PostingOrder: 2, Amount: amount(1500)}}
		end := row{Kind: "count", Data: data{Wallet: "w", Phase: "Ende", Date: day, PostingOrder: 3, Amount: amount(28500)}}
		if pooled {
			end.Data.Wallet, end.Data.Fields = "", map[string]string{"countScope": "all"}
		}
		return []row{{ID: "w", Kind: "wallet"}, start, paid, end}
	}
	for _, c := range []struct {
		kind, method string
		want         int64
	}{
		{"reimbursement", "", 20000}, {"fee", "", 20000}, {"expense", "", 20000}, {"expense", "Bar", 20000},
		{"income", "", 17000}, {"expense", "Karte", 18500}, {"outlay", "", 18500},
	} {
		if got, ok := walletRevenue(rows(c.kind, c.method, false), "w"); !ok || got != c.want {
			t.Errorf("%s %q: wallet takings %d (%t), want %d", c.kind, c.method, got, ok, c.want)
		}
		if got, ok := pooledRevenue(rows(c.kind, c.method, true)); !ok || got != c.want {
			t.Errorf("%s %q: pooled takings %d (%t), want %d", c.kind, c.method, got, ok, c.want)
		}
	}
	// Card proceeds paid out into a wallet are cash that was not taken there.
	payout := rows("payout", "", false)
	payout[2].Data.Account, payout[2].Data.To = "terminal", "w"
	if got, ok := walletRevenue(payout, "w"); !ok || got != 17000 {
		t.Errorf("payout into a wallet: %d (%t)", got, ok)
	}
	// Without a method and an account nothing says that cash was used.
	unnamed := rows("reimbursement", "", true)
	unnamed[2].Data.Account = ""
	if got, ok := pooledRevenue(unnamed); !ok || got != 18500 {
		t.Errorf("reimbursement without an account: %d (%t)", got, ok)
	}
	settled := append(rows("fee", "", false), row{ID: "settlement:w", Kind: "income", Data: data{Wallet: "w", Method: "Bar", Date: day, PostingOrder: 4, Amount: amount(20000)}})
	if err := validateSettlement(settled); err != nil {
		t.Errorf("settlement with a fee from the wallet: %v", err)
	}
	// A wallet that only passed a payout on to a reimbursement and was never
	// counted has no takings to settle. Cash booked by hand still needs counts.
	passed := []row{
		{ID: "w", Kind: "wallet"},
		{ID: "p", Kind: "payout", Data: data{Account: "terminal", To: "w", Date: day, PostingOrder: 1, Amount: amount(5000)}},
		{ID: "r", Kind: "reimbursement", Data: data{Account: "w", Date: day, PostingOrder: 2, Amount: amount(5000)}},
	}
	if err := validateSettlement(passed); err != nil {
		t.Errorf("a wallet that was never counted: %v", err)
	}
	if err := validateSettlement(append(passed, row{ID: "i", Kind: "income", Data: data{Account: "w", Method: "Bar", Date: day, PostingOrder: 3, Amount: amount(100)}})); err == nil {
		t.Error("cash income of a wallet that was never counted passed")
	}
	if !slices.Contains(statementKinds, "payout") {
		t.Error("the comparison with last year's event leaves out payouts")
	}
	for _, kind := range []string{"reimbursement", "fee", "payout"} {
		if !slices.Contains(settlementKinds, kind) {
			t.Errorf("a period's settlement check leaves out %s", kind)
		}
	}
}
