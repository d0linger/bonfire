package main

import (
	"strconv"
	"testing"
)

// An event hands its counted takings over to the cashbook: a receipt entered
// there by hand, or a new one, is allocated to the count, the event's own
// posting goes to zero and so does its observed balance, so the takings count
// once and the event closes. A changed count changes the handover with it.
func TestEventHandover(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	const day = "2086-12-19"
	number := func(n int64) *int64 { return &n }
	year := f.atomic(a.years, "/api/years", fiscalYear{Name: "Synthetic handover year", Starts: "2086-10-01", Ends: "2087-09-30"}).(fiscalYear)
	ledger := f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", year.ID)
	post := func(event string, ops ...op) {
		t.Helper()
		f.event = event
		f.atomic(a.syncEvent, "/api/online?event="+event, request{Ops: ops})
	}
	count := func(phase string, n int64) op {
		return op{ID: uuid(), Target: countKey("count", "till", phase), Kind: "count", Data: data{Label: phase, Date: day, Amount: number(n), Wallet: "till", Phase: phase,
			Fields: map[string]string{"countMode": "amount", "countScope": "wallet"}}}
	}
	till := func() op {
		return op{ID: uuid(), Target: "till", Kind: "wallet", Data: data{Label: "Synthetic till", Date: day}}
	}
	const path = "/api/events/handover"

	// As in practice: the takings were posted in the event and entered in the
	// cashbook by hand as well.
	stand := f.atomic(a.events, "/api/events", event{Name: "Synthetic stand", Year: year.ID, Starts: day, Ends: day}).(event).ID
	posted := op{ID: uuid(), Target: "settlement:till", Kind: "income", Data: data{Label: "Synthetic takings", Date: day, Amount: number(84520), Method: "Bar", Wallet: "till", Account: "till", Reference: "wallet-settlement"}}
	observed := op{ID: uuid(), Target: uuid(), Kind: "actual", Data: data{Label: "Synthetic observed", Date: day, Amount: number(84520)}}
	post(stand, till(), count("Anfang", 57000), count("Ende", 141520), posted, observed)
	post(ledger, op{ID: uuid(), Target: "by-hand", Kind: "income", Data: data{Label: "Synthetic takings by hand", Date: "2086-12-20", Amount: number(84520), Method: "Bar"}})
	f.event = stand
	q := eventHandover{Event: stand, Wallet: "till", Request: uuid(), Reason: "Handed over to the cashbook", Counted: 84520, PostRevision: 1,
		Receipt: "by-hand", SourceRevision: 1, Observe: true, ActualTarget: observed.Target, ActualRevision: 1, Actual: 0}
	// A receipt of another amount is not taken over: it would be changed.
	post(ledger, op{ID: uuid(), Target: "other-amount", Kind: "income", Data: data{Label: "Synthetic other receipt", Date: day, Amount: number(5000), Method: "Bar"}})
	f.event = stand
	wrong := q
	wrong.Request, wrong.Receipt = uuid(), "other-amount"
	if _, err := f.request(t.Context(), a.handOverEvent, path, wrong); err == nil {
		t.Fatal("a receipt of another amount was taken over")
	}
	f.atomic(a.handOverEvent, path, q)
	f.atomic(a.handOverEvent, path, q)
	for _, check := range [][3]string{
		{"SELECT (data->>'Amount') FROM entries WHERE event=$1 AND id='settlement:till'", stand, "0"},
		{"SELECT (data->>'Amount') FROM entries WHERE event=$1 AND id='" + observed.Target + "'", stand, "0"},
		{"SELECT string_agg(amount::text,',') FROM wallet_receipt_links WHERE event=$1", stand, "84520"},
		{"SELECT count(*)::text FROM entries WHERE event=$1 AND kind='income'", ledger, "2"},
		{"SELECT (data->>'Amount') FROM entries WHERE event=$1 AND id='other-amount'", ledger, "5000"},
	} {
		if got := f.value(check[0], check[1]); got != check[2] {
			t.Fatalf("%s: got %s, want %s", check[0], got, check[2])
		}
	}
	f.atomic(a.syncEvent, "/api/online?event="+stand, request{Action: "Abschluss"})
	if got := f.value("SELECT closed::text FROM events WHERE id=$1", stand); got != "true" {
		t.Fatalf("the event did not close after the handover: %s", got)
	}

	// Without a receipt in the cashbook the handover books one.
	fair := f.atomic(a.events, "/api/events", event{Name: "Synthetic fair", Year: year.ID, Starts: day, Ends: day}).(event).ID
	post(fair, till(), count("Anfang", 10000), count("Ende", 30000))
	f.event = fair
	fresh := eventHandover{Event: fair, Wallet: "till", Request: uuid(), Reason: "Handed over to the cashbook", Counted: 20000, Label: "Handover synthetic fair", Date: day}
	created := f.atomic(a.handOverEvent, path, fresh).(map[string]string)["Receipt"]
	if got := f.value("SELECT (data->>'Amount')||' '||(data->>'Method') FROM entries WHERE event=$1 AND id=$2", ledger, created); got != "20000 Bar" {
		t.Fatalf("the new receipt reads %q", got)
	}
	// A count corrected later moves the handover up and down with it.
	recount := func(n, base int64) {
		t.Helper()
		o := count("Ende", n)
		o.Base, o.Data.Note = base, "Synthetic recount"
		post(fair, o)
		f.event = fair
	}
	for i, step := range []struct{ end, counted int64 }{{35000, 25000}, {28000, 18000}} {
		recount(step.end, int64(i+1))
		change := eventHandover{Event: fair, Wallet: "till", Request: uuid(), Reason: "Recounted", Counted: step.counted,
			Receipt: created, SourceRevision: int64(i + 1), Revision: int64(i + 1)}
		f.atomic(a.handOverEvent, path, change)
		want := strconv.FormatInt(step.counted, 10)
		if got := f.value("SELECT (data->>'Amount') FROM entries WHERE event=$1 AND id=$2", ledger, created); got != want {
			t.Fatalf("the receipt took %s after the recount, want %s", got, want)
		}
		if got := f.value("SELECT amount::text FROM wallet_receipt_links WHERE event=$1", fair); got != want {
			t.Fatalf("the allocation took %s after the recount, want %s", got, want)
		}
	}
	// Nothing left to hand over is refused.
	again := fresh
	again.Request, again.Counted = uuid(), 18000
	if _, err := f.request(t.Context(), a.handOverEvent, path, again); err == nil {
		t.Fatal("a second handover of the same takings was accepted")
	}
	// A handover of the same amount still checks the count it was shown.
	recount(30000, 3)
	stale := eventHandover{Event: fair, Wallet: "till", Request: uuid(), Reason: "Recounted", Counted: 18000, Receipt: created, SourceRevision: 3, Revision: 3}
	if _, err := f.request(t.Context(), a.handOverEvent, path, stale); err == nil {
		t.Fatal("a handover against a stale count was accepted")
	}
	// An unchanged handover is recorded again and can be retried: the observed balance is set once.
	recount(28000, 4)
	same := eventHandover{Event: fair, Wallet: "till", Request: uuid(), Reason: "Confirmed", Counted: 18000, Receipt: created, SourceRevision: 3, Revision: 3,
		Observe: true, ActualLabel: "Synthetic observed after", Actual: 0}
	f.atomic(a.handOverEvent, path, same)
	f.atomic(a.handOverEvent, path, same)
	if got := f.value("SELECT count(*)::text FROM entries WHERE event=$1 AND kind='actual'", fair); got != "1" {
		t.Fatalf("the retried handover recorded %s observed balances", got)
	}
	// A recount to nothing releases the handover; the receipt stays to be deleted with a reason.
	recount(10000, 5)
	nothing := eventHandover{Event: fair, Wallet: "till", Request: uuid(), Reason: "Nothing was taken", Counted: 0, Receipt: created, SourceRevision: 3, Revision: 4}
	f.atomic(a.handOverEvent, path, nothing)
	if got := f.value("SELECT coalesce(sum(amount),0)::text FROM wallet_receipt_links WHERE event=$1", fair); got != "0" {
		t.Fatalf("the released handover still allocates %s", got)
	}
	if got := f.value("SELECT (data->>'Amount') FROM entries WHERE event=$1 AND id=$2", ledger, created); got != "18000" {
		t.Fatalf("the receipt changed to %s on a release", got)
	}
}
