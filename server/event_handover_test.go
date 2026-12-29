package main

import (
	"strconv"
	"strings"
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
	// The latest balance change of an event, as the dialog saw it.
	seen := func(event string) int64 {
		n, _ := strconv.ParseInt(f.value("SELECT coalesce(max(balance_order),0)::text FROM entries WHERE event=$1", event), 10, 64)
		return n
	}
	// What the receipts allocated to the count came to, as the dialog showed it.
	linked := func(event string) int64 {
		n, _ := strconv.ParseInt(f.value("SELECT coalesce(sum(amount),0)::text FROM wallet_receipt_links WHERE event=$1 AND wallet='till'", event), 10, 64)
		return n
	}
	countAt := func(event, phase string, n, base int64) {
		t.Helper()
		o := count(phase, n)
		o.Base = base
		if base > 0 {
			o.Data.Note = "Synthetic recount"
		}
		post(event, o)
		f.event = event
	}

	// As in practice: the takings were posted in the event and entered in the
	// cashbook by hand as well.
	stand := f.atomic(a.events, "/api/events", event{Name: "Synthetic stand", Year: year.ID, Starts: day, Ends: day}).(event).ID
	posted := op{ID: uuid(), Target: "settlement:till", Kind: "income", Data: data{Label: "Synthetic takings", Date: day, Amount: number(84520), Method: "Bar", Wallet: "till", Account: "till", Reference: "wallet-settlement"}}
	observed := op{ID: uuid(), Target: uuid(), Kind: "actual", Data: data{Label: "Synthetic observed", Date: day, Amount: number(84520)}}
	post(stand, till(), count("Anfang", 57000), count("Ende", 141520), posted, observed)
	post(ledger, op{ID: uuid(), Target: "by-hand", Kind: "income", Data: data{Label: "Synthetic takings by hand", Date: "2086-12-20", Amount: number(84520), Method: "Bar"}})
	f.event = stand
	q := eventHandover{Linked: linked(stand), Event: stand, Wallet: "till", Request: uuid(), Reason: "Handed over to the cashbook", Counted: 84520, PostRevision: 1,
		Receipt: "by-hand", SourceRevision: 1, Observe: true, ActualTarget: observed.Target, ActualRevision: 1, Actual: 0}
	// A receipt of another amount is not taken over: it would be changed.
	post(ledger, op{ID: uuid(), Target: "other-amount", Kind: "income", Data: data{Label: "Synthetic other receipt", Date: day, Amount: number(5000), Method: "Bar"}})
	f.event = stand
	q.Seen = seen(stand)
	wrong := q
	wrong.Request, wrong.Receipt = uuid(), "other-amount"
	if _, err := f.request(t.Context(), a.handOverEvent, path, wrong); err == nil || !strings.Contains(err.Error(), "another amount than the cash") {
		t.Fatalf("a receipt of another amount was refused with %v", err)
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
	// Each workspace's audit names the device of that workspace.
	if got := f.value(`SELECT count(*)::text FROM audit a JOIN devices v ON v.id=a.actor_device WHERE a.action IN ('Übergabe ans Kassenbuch','Wallet receipt allocation') AND a.subject=$1 AND v.event=a.event`, q.Request); got != "4" {
		t.Fatalf("%s handover audits name their own workspace's device", got)
	}
	f.atomic(a.syncEvent, "/api/online?event="+stand, request{Action: "Abschluss"})
	if got := f.value("SELECT closed::text FROM events WHERE id=$1", stand); got != "true" {
		t.Fatalf("the event did not close after the handover: %s", got)
	}

	// Without a receipt in the cashbook the handover books one.
	fair := f.atomic(a.events, "/api/events", event{Name: "Synthetic fair", Year: year.ID, Starts: day, Ends: day}).(event).ID
	post(fair, till(), count("Anfang", 10000), count("Ende", 30000))
	f.event = fair
	fresh := eventHandover{Linked: linked(fair), Event: fair, Wallet: "till", Request: uuid(), Reason: "Handed over to the cashbook", Counted: 20000, Label: "Handover synthetic fair", Date: day}
	created := f.atomic(a.handOverEvent, path, fresh).(map[string]string)["Receipt"]
	// A retry answers with the same receipt.
	if again, err := f.request(t.Context(), a.handOverEvent, path, fresh); err != nil || again.(map[string]string)["Receipt"] != created {
		t.Fatalf("the retried handover answered %v, %v", again, err)
	}
	if got := f.value("SELECT (data->>'Amount')||' '||(data->>'Method')||' '||(data->>'Reference') FROM entries WHERE event=$1 AND id=$2", ledger, created); got != "20000 Bar event-handover" {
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
		change := eventHandover{Linked: linked(fair), Event: fair, Wallet: "till", Request: uuid(), Reason: "Recounted", Counted: step.counted,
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
	again.Request, again.Counted, again.Linked = uuid(), 18000, linked(fair)
	if _, err := f.request(t.Context(), a.handOverEvent, path, again); err == nil || !strings.Contains(err.Error(), "Nothing is left") {
		t.Fatalf("a second handover of the same takings was refused with %v", err)
	}
	// So is one worked out before another receipt was allocated to the count.
	behind := again
	behind.Request, behind.Linked = uuid(), 0
	if _, err := f.request(t.Context(), a.handOverEvent, path, behind); err == nil || !strings.Contains(err.Error(), "The count changed") {
		t.Fatalf("a handover from before an allocation was refused with %v", err)
	}
	// A handover of the same amount still checks the count it was shown.
	recount(30000, 3)
	stale := eventHandover{Linked: linked(fair), Event: fair, Wallet: "till", Request: uuid(), Reason: "Recounted", Counted: 18000, Receipt: created, SourceRevision: 3, Revision: 3}
	if _, err := f.request(t.Context(), a.handOverEvent, path, stale); err == nil {
		t.Fatal("a handover against a stale count was accepted")
	}
	// An unchanged handover is recorded again and can be retried: the observed balance is set once.
	recount(28000, 4)
	// A booking dated after the event's end moves the observed balance's date with it.
	post(fair, op{ID: uuid(), Target: uuid(), Kind: "expense", Data: data{Label: "Synthetic late invoice", Date: "2086-12-22", Amount: number(300), Method: "Bar"}})
	f.event = fair
	same := eventHandover{Linked: linked(fair), Event: fair, Wallet: "till", Request: uuid(), Reason: "Confirmed", Counted: 18000, Receipt: created, SourceRevision: 3, Revision: 3,
		Observe: true, ActualLabel: "Synthetic observed after", Actual: 0, Seen: seen(fair)}
	f.atomic(a.handOverEvent, path, same)
	f.atomic(a.handOverEvent, path, same)
	if got := f.value("SELECT count(*)::text FROM entries WHERE event=$1 AND kind='actual'", fair); got != "1" {
		t.Fatalf("the retried handover recorded %s observed balances", got)
	}
	if got := f.value("SELECT data->>'Date' FROM entries WHERE event=$1 AND kind='actual'", fair); got != "2086-12-22" {
		t.Fatalf("the observed balance is dated %s, before the booking it covers", got)
	}
	// A recount to nothing releases the handover; the receipt stays to be deleted with a reason.
	recount(10000, 5)
	nothing := eventHandover{Linked: linked(fair), Event: fair, Wallet: "till", Request: uuid(), Reason: "Nothing was taken", Counted: 0, Receipt: created, SourceRevision: 3, Revision: 4}
	f.atomic(a.handOverEvent, path, nothing)
	if got := f.value("SELECT coalesce(sum(amount),0)::text FROM wallet_receipt_links WHERE event=$1", fair); got != "0" {
		t.Fatalf("the released handover still allocates %s", got)
	}
	if got := f.value("SELECT (data->>'Amount') FROM entries WHERE event=$1 AND id=$2", ledger, created); got != "18000" {
		t.Fatalf("the receipt changed to %s on a release", got)
	}
	// Allocated again by hand after the release, the receipt still follows a recount as the one the handover took.
	number64 := func(query string, args ...any) int64 {
		n, _ := strconv.ParseInt(f.value(query, args...), 10, 64)
		return n
	}
	linkRevision := func() int64 {
		return number64("SELECT max(revision)::text FROM wallet_receipt_links WHERE event=$1 AND receipt=$2", fair, created)
	}
	receiptRevision := func() int64 {
		return number64("SELECT revision::text FROM entries WHERE event=$1 AND id=$2", ledger, created)
	}
	endRevision := func() int64 {
		return number64("SELECT revision::text FROM entries WHERE event=$1 AND kind='count' AND data->>'Phase'='Ende'", fair)
	}
	recount(28000, endRevision())
	f.atomic(a.saveWalletLink, "/api/events/wallet-links", walletReceiptChange{Event: fair, Wallet: "till", Receipt: created, Request: uuid(), Reason: "Synthetic reassignment",
		SourceRevision: receiptRevision(), Revision: linkRevision(), Amount: 18000, Counted: 18000})
	recount(25000, endRevision())
	// An observed balance is kept once: a new one beside the one recorded before is refused.
	twice := eventHandover{Linked: linked(fair), Event: fair, Wallet: "till", Request: uuid(), Reason: "Recounted", Counted: 15000, Receipt: created,
		SourceRevision: receiptRevision(), Revision: linkRevision(), Observe: true, ActualLabel: "Synthetic second observed", Seen: seen(fair)}
	if _, err := f.request(t.Context(), a.handOverEvent, path, twice); err == nil || !strings.Contains(err.Error(), "The event changed") {
		t.Fatalf("a second observed balance was refused with %v", err)
	}
	again2 := twice
	again2.Request, again2.Observe, again2.ActualLabel, again2.Seen = uuid(), false, "", 0
	f.atomic(a.handOverEvent, path, again2)
	if got := f.value("SELECT (data->>'Amount') FROM entries WHERE event=$1 AND id=$2", ledger, created); got != "15000" {
		t.Fatalf("the reassigned receipt took %s after the recount", got)
	}

	// A receipt that merely funds the count is never corrected by a handover, and
	// other receipts above a recount are named before anything is handed over.
	market := f.atomic(a.events, "/api/events", event{Name: "Synthetic market", Year: year.ID, Starts: day, Ends: day}).(event).ID
	post(market, till(), count("Anfang", 0), count("Ende", 10000))
	post(ledger, op{ID: uuid(), Target: "funds-several", Kind: "income", Data: data{Label: "Synthetic shared receipt", Date: day, Amount: number(30000), Method: "Bar"}})
	f.event = market
	f.atomic(a.saveWalletLink, "/api/events/wallet-links", walletReceiptChange{Event: market, Wallet: "till", Receipt: "funds-several", Request: uuid(), SourceRevision: 1, Amount: 4000, Counted: 10000})
	shared := eventHandover{Linked: linked(market), Event: market, Wallet: "till", Request: uuid(), Reason: "Handed over to the cashbook", Counted: 10000, Receipt: "funds-several", SourceRevision: 1, Revision: 1}
	if _, err := f.request(t.Context(), a.handOverEvent, path, shared); err == nil {
		t.Fatal("a handover corrected a receipt it never took")
	}
	if got := f.value("SELECT (data->>'Amount') FROM entries WHERE event=$1 AND id='funds-several'", ledger); got != "30000" {
		t.Fatalf("the shared receipt changed to %s", got)
	}
	// The receipt list tells the dialog which receipt a handover took, so it promises no correction the server refuses.
	choice := func(ev, receipt string) map[string]any {
		t.Helper()
		got, err := f.request(t.Context(), a.walletLinks, "/api/events/wallet-links?event="+ev+"&wallet=till&search=", nil)
		if err != nil {
			t.Fatal(err)
		}
		for _, r := range got.([]map[string]any) {
			if r["ID"] == receipt {
				return r
			}
		}
		t.Fatalf("receipt %s is not offered", receipt)
		return nil
	}
	if r := choice(market, "funds-several"); r["Handed"] != nil || r["Method"] != "Bar" || r["EventAssigned"] != false {
		t.Fatalf("an ordinary allocation is listed as handed over: %v %v %v", r["Handed"], r["Method"], r["EventAssigned"])
	}
	// A receipt assigned to an event as a whole is named as such, so the dialog refuses it before it is sent.
	post(ledger, op{ID: uuid(), Target: "whole-event", Kind: "income", Data: data{Label: "Synthetic whole-event receipt", Date: day, Amount: number(10000), Method: "Bar"}})
	f.event = ledger
	f.atomic(a.saveEventBookings, "/api/events/bookings", eventBookingChange{Request: uuid(), Ledger: ledger, Event: market, Reason: "Synthetic assignment",
		Entries: []eventBookingTarget{{ID: "whole-event", SourceRevision: 1}}})
	f.event = market
	if r := choice(market, "whole-event"); r["EventAssigned"] != true {
		t.Fatalf("a receipt assigned to the event is listed with %v", r["EventAssigned"])
	}
	countAt(market, "Ende", 3000, 1)
	over := eventHandover{Linked: linked(market), Event: market, Wallet: "till", Request: uuid(), Reason: "Handed over to the cashbook", Counted: 3000, Label: "Handover synthetic market", Date: day}
	if _, err := f.request(t.Context(), a.handOverEvent, path, over); err == nil || !strings.Contains(err.Error(), "Other receipts allocated") {
		t.Fatalf("a recount below other receipts was refused with %v", err)
	}

	// A receipt entered by notes and coins follows a recount without them, and an
	// observed balance worked out before a later booking is refused.
	kiosk := f.atomic(a.events, "/api/events", event{Name: "Synthetic kiosk", Year: year.ID, Starts: day, Ends: day}).(event).ID
	post(kiosk, till(), count("Anfang", 0), count("Ende", 5000))
	post(ledger, op{ID: uuid(), Target: "by-coins", Kind: "income", Data: data{Label: "Synthetic counted receipt", Date: day, Amount: number(5000), Method: "Bar", Pieces: map[string]int64{"2000": 2, "1000": 1}, Fields: map[string]string{"countMode": "pieces"}}})
	f.event = kiosk
	f.atomic(a.handOverEvent, path, eventHandover{Linked: linked(kiosk), Event: kiosk, Wallet: "till", Request: uuid(), Reason: "Handed over to the cashbook", Counted: 5000, Receipt: "by-coins", SourceRevision: 1})
	countAt(kiosk, "Ende", 4000, 1)
	f.atomic(a.handOverEvent, path, eventHandover{Linked: linked(kiosk), Event: kiosk, Wallet: "till", Request: uuid(), Reason: "Recounted", Counted: 4000, Receipt: "by-coins", SourceRevision: 1, Revision: 1})
	if got := f.value("SELECT (data->>'Amount')||' '||coalesce(data->>'Pieces','none')||' '||coalesce(data->'Fields'->>'countMode','none') FROM entries WHERE event=$1 AND id='by-coins'", ledger); got != "4000 none none" {
		t.Fatalf("the counted receipt reads %q after the recount", got)
	}
	before := seen(kiosk)
	post(kiosk, op{ID: uuid(), Target: uuid(), Kind: "expense", Data: data{Label: "Synthetic later expense", Date: day, Amount: number(500), Method: "Bar"}})
	f.event = kiosk
	late := eventHandover{Linked: linked(kiosk), Event: kiosk, Wallet: "till", Request: uuid(), Reason: "Confirmed", Counted: 4000, Receipt: "by-coins", SourceRevision: 2, Revision: 2,
		Observe: true, ActualLabel: "Synthetic observed after", Actual: 0, Seen: before}
	if _, err := f.request(t.Context(), a.handOverEvent, path, late); err == nil || !strings.Contains(err.Error(), "The event changed") {
		t.Fatalf("an observed balance from before a later booking was refused with %v", err)
	}
	// So is one from before an opening balance was entered.
	before = seen(kiosk)
	opening := uuid()
	post(kiosk, op{ID: uuid(), Target: opening, Kind: "opening", Data: data{Label: "Synthetic opening", Date: day, Amount: number(700)}})
	f.event = kiosk
	late.Request, late.Seen = uuid(), before
	if _, err := f.request(t.Context(), a.handOverEvent, path, late); err == nil || !strings.Contains(err.Error(), "The event changed") {
		t.Fatalf("an observed balance from before an opening balance was refused with %v", err)
	}
	// And one from before an amount it counted was removed.
	late.Request, late.Seen, late.SeenRows = uuid(), seen(kiosk), []string{opening}
	f.atomic(a.changeEventEntry, "/api/events/entries", map[string]any{"Action": "remove", "Event": kiosk, "Target": opening, "Request": uuid(), "Revision": 1, "Reason": "Entered by mistake"})
	f.event = kiosk
	if _, err := f.request(t.Context(), a.handOverEvent, path, late); err == nil || !strings.Contains(err.Error(), "The event changed") {
		t.Fatalf("an observed balance from before a removal was refused with %v", err)
	}

	// A receipt paid otherwise holds no cash and is not handed over.
	transfer := f.atomic(a.events, "/api/events", event{Name: "Synthetic transfer stand", Year: year.ID, Starts: day, Ends: day}).(event).ID
	post(transfer, till(), count("Anfang", 0), count("Ende", 2000))
	post(ledger, op{ID: uuid(), Target: "by-transfer", Kind: "income", Data: data{Label: "Synthetic transfer", Date: day, Amount: number(2000), Method: "Überweisung"}})
	f.event = transfer
	cashless := eventHandover{Linked: linked(transfer), Event: transfer, Wallet: "till", Request: uuid(), Reason: "Handed over to the cashbook", Counted: 2000, Receipt: "by-transfer", SourceRevision: 1}
	if _, err := f.request(t.Context(), a.handOverEvent, path, cashless); err == nil || !strings.Contains(err.Error(), "cash receipt") {
		t.Fatalf("a receipt by transfer was refused with %v", err)
	}

	// A receipt changed since its handover is not corrected by a recount, but the
	// handover is still released, even while the receipt funds another event too.
	duo := f.atomic(a.events, "/api/events", event{Name: "Synthetic duo", Year: year.ID, Starts: day, Ends: day}).(event).ID
	post(duo, till(), count("Anfang", 0), count("Ende", 3000))
	post(ledger, op{ID: uuid(), Target: "duo-cash", Kind: "income", Data: data{Label: "Synthetic duo receipt", Date: day, Amount: number(3000), Method: "Bar"}})
	f.event = duo
	f.atomic(a.handOverEvent, path, eventHandover{Linked: linked(duo), Event: duo, Wallet: "till", Request: uuid(), Reason: "Handed over to the cashbook", Counted: 3000, Receipt: "duo-cash", SourceRevision: 1})
	raised := op{ID: uuid(), Target: "duo-cash", Kind: "income", Base: 1, Data: data{Label: "Synthetic duo receipt", Date: day, Amount: number(5000), Method: "Bar", Note: "Synthetic second till"}}
	post(ledger, raised)
	if r := choice(duo, "duo-cash"); r["Handed"] != int64(3000) || r["Total"] != int64(5000) {
		t.Fatalf("the raised receipt is listed with %v handed over of %v", r["Handed"], r["Total"])
	}
	partner := f.atomic(a.events, "/api/events", event{Name: "Synthetic partner", Year: year.ID, Starts: day, Ends: day}).(event).ID
	post(partner, till(), count("Anfang", 0), count("Ende", 2000))
	f.atomic(a.saveWalletLink, "/api/events/wallet-links", walletReceiptChange{Event: partner, Wallet: "till", Receipt: "duo-cash", Request: uuid(), SourceRevision: 2, Amount: 2000, Counted: 2000})
	countAt(duo, "Ende", 2500, 1)
	edited := eventHandover{Linked: linked(duo), Event: duo, Wallet: "till", Request: uuid(), Reason: "Recounted", Counted: 2500, Receipt: "duo-cash", SourceRevision: 2, Revision: 1}
	if _, err := f.request(t.Context(), a.handOverEvent, path, edited); err == nil || !strings.Contains(err.Error(), "another amount than the cash") {
		t.Fatalf("a receipt changed since its handover was refused with %v", err)
	}
	countAt(duo, "Ende", 0, 2)
	f.atomic(a.handOverEvent, path, eventHandover{Linked: linked(duo), Event: duo, Wallet: "till", Request: uuid(), Reason: "Nothing was taken", Counted: 0, Receipt: "duo-cash", SourceRevision: 2, Revision: 1})
	if got := f.value("SELECT string_agg(amount::text,',' ORDER BY amount) FROM wallet_receipt_links WHERE receipt='duo-cash' AND source_event=$1", ledger); got != "0,2000" {
		t.Fatalf("the shared receipt's allocations read %s after the release", got)
	}
	if got := f.value("SELECT (data->>'Amount') FROM entries WHERE event=$1 AND id='duo-cash'", ledger); got != "5000" {
		t.Fatalf("the shared receipt changed to %s on a release", got)
	}

	// Handed over and closed in one step: a refused close leaves no handover behind.
	booth := f.atomic(a.events, "/api/events", event{Name: "Synthetic booth", Year: year.ID, Starts: day, Ends: day}).(event).ID
	post(booth, till(), count("Anfang", 0), count("Ende", 6000))
	f.event = booth
	both := eventHandover{Linked: linked(booth), Event: booth, Wallet: "till", Request: uuid(), Reason: "Handed over to the cashbook", Counted: 6000,
		Label: "Handover synthetic booth", Date: day, Close: true, ClosingNote: "Synthetic closing note"}
	noted := both
	noted.Request, noted.Close = uuid(), false
	if _, err := f.request(t.Context(), a.handOverEvent, path, noted); err == nil || !strings.Contains(err.Error(), "A closing note goes with a closing") {
		t.Fatalf("a closing note without a close was refused with %v", err)
	}
	incomes := func() string {
		return f.value("SELECT count(*)::text FROM entries WHERE event=$1 AND kind='income'", ledger)
	}
	booked := incomes()
	// Without an observed balance the event cannot close, so nothing is handed over.
	if _, err := f.request(t.Context(), a.handOverEvent, path, both); err == nil {
		t.Fatal("an event without an observed balance closed")
	}
	if incomes() != booked || linked(booth) != 0 || f.value("SELECT closed::text FROM events WHERE id=$1", booth) != "false" ||
		f.value("SELECT count(*)::text FROM audit WHERE subject=$1", both.Request) != "0" {
		t.Fatal("a refused close left part of the handover behind")
	}
	both.Request, both.Observe, both.ActualLabel, both.Seen = uuid(), true, "Observed balance after the handover", seen(booth)
	handed := f.atomic(a.handOverEvent, path, both).(map[string]string)["Receipt"]
	for _, check := range [][3]string{
		{"SELECT closed::text FROM events WHERE id=$1", booth, "true"},
		{"SELECT note FROM event_closures WHERE event=$1 ORDER BY version DESC LIMIT 1", booth, "Synthetic closing note"},
		{"SELECT string_agg(amount::text,',') FROM wallet_receipt_links WHERE event=$1", booth, "6000"},
		{"SELECT (data->>'Amount') FROM entries WHERE event=$1 AND id='" + handed + "'", ledger, "6000"},
		// The closing's audit names the event's own device, not the cashbook's.
		{"SELECT count(*)::text FROM audit a JOIN devices v ON v.id=a.actor_device WHERE a.action='Veranstaltungsabschluss' AND a.event=$1 AND v.event=a.event", booth, "1"},
	} {
		if got := f.value(check[0], check[1]); got != check[2] {
			t.Fatalf("%s: got %s, want %s", check[0], got, check[2])
		}
	}
	// A retry answers as the first request did and closes nothing twice.
	if again, err := f.request(t.Context(), a.handOverEvent, path, both); err != nil || again.(map[string]string)["Receipt"] != handed {
		t.Fatalf("the retried handover and close answered %v, %v", again, err)
	}
	if got := f.value("SELECT count(*)::text FROM event_closures WHERE event=$1", booth); got != "1" {
		t.Fatalf("the retry closed the event %s times", got)
	}
	f.reasonStaysWithAllocation()
}

// reasonStaysWithAllocation checks that a handover wrote its reason into no
// note: everyone who may open a workspace reads those.
func (f *transactionFixture) reasonStaysWithAllocation() {
	f.t.Helper()
	if f.value("SELECT (count(*)>0)::text FROM wallet_receipt_revisions WHERE handover AND reason<>''") != "true" {
		f.t.Fatal("no handover kept its reason")
	}
	if got := f.value(`SELECT coalesce(string_agg(DISTINCT j.kind||' '||w.reason,', '),'') FROM journal_history j
		JOIN wallet_receipt_revisions w ON w.handover AND w.reason<>'' AND w.reason=j.data->>'Note'`); got != "" {
		f.t.Fatalf("the reason of a handover is a note of: %s", got)
	}
}

// An event over the end of an approved period keeps the balance observed
// there; its handover records what is left as a balance of its own.
func TestHandoverAfterApprovedPeriod(t *testing.T) {
	f := newTxFixture(t)
	// Also where the period covers the event's last day, or only a balance
	// observed after it, and the counts and the handover came later.
	// What the till paid stays posted in the event, dated on the closing count.
	for _, c := range []struct {
		year, next, since, ends, handed, want string
		paid                                  int64
	}{
		{"2711", "2712", "-01-01", "-02-02", "-02-02", "-02-02", 0},
		{"2761", "2762", "-01-01", "-01-31", "-02-01", "-02-02", 1500},
		{"2763", "2764", "-01-01", "-01-31", "-02-03", "-02-03", 0},
		{"2767", "2768", "-01-31", "-01-30", "-02-01", "-02-02", 0},
	} {
		t.Run(c.year, func(t *testing.T) {
			f.handoverAfterPeriod(t, c.year, c.next, c.since, c.ends, c.handed, c.want, c.paid)
		})
	}
}

func (f *transactionFixture) handoverAfterPeriod(t *testing.T, year, next, since, ends, handed, want string, paid int64) {
	from, _, ledger, _ := f.carryLedgers(year, next)
	fair := f.atomic(f.app.events, "/api/events", event{Name: "Synthetic fair", Year: from.ID, Starts: year + "-01-30", Ends: year + ends}).(event).ID
	count := func(phase, day string, cents int64) op {
		return op{ID: uuid(), Target: countKey("count", "till", phase), Kind: "count", Data: data{Label: phase, Date: day, Amount: amount(cents), Wallet: "till", Phase: phase,
			Fields: map[string]string{"countMode": "amount", "countScope": "wallet"}}}
	}
	observed, period := balanceEntry("actual", year+"-01-31", 0), balanceEntry("period", year+since, 0)
	period.Data.To = year + "-01-31"
	f.mustBook(fair, op{ID: uuid(), Target: "till", Kind: "wallet", Data: data{Label: "Synthetic till", Date: year + "-01-30"}}, balanceEntry("opening", max(year+"-01-30", year+since), 0), observed)
	f.mustBook(ledger, balanceEntry("opening", year+since, 0), balanceEntry("actual", year+"-01-31", 0), period)
	f.event = ledger
	f.atomic(f.app.manage, "/api/manage", map[string]string{"Action": "period-close", "Target": period.Target})
	f.mustBook(fair, count("Anfang", year+"-02-01", 0))
	if paid > 0 {
		expense := balanceEntry("expense", year+"-02-01", paid)
		expense.Data.Method, expense.Data.Wallet, expense.Data.Account = "Bar", "till", "till"
		f.mustBook(fair, expense)
	}
	f.mustBook(fair, count("Ende", year+"-02-02", 6000-paid))
	f.event = fair
	seen, _ := strconv.ParseInt(f.value("SELECT coalesce(max(balance_order),0)::text FROM entries WHERE event=$1", fair), 10, 64)
	f.atomic(f.app.handOverEvent, "/api/events/handover", eventHandover{Event: fair, Wallet: "till", Request: uuid(), Reason: "Handed over to the cashbook", Counted: 6000, Kept: paid,
		Label: "Handover synthetic fair", Date: year + handed, Observe: true, ActualTarget: observed.Target, ActualRevision: 1, ActualLabel: "Synthetic observed after", Seen: seen})
	if got := f.value("SELECT string_agg(data->>'Date'||' '||revision,',' ORDER BY data->>'Date') FROM entries WHERE event=$1 AND kind='actual'", fair); got != year+"-01-31 1,"+year+want+" 1" {
		t.Fatalf("observed balances after the handover: %s", got)
	}
	kept := "none"
	if paid > 0 {
		kept = strconv.FormatInt(paid, 10) + " " + year + "-02-02"
	}
	if got := f.value("SELECT coalesce((SELECT (data->>'Amount')||' '||(data->>'Date') FROM entries WHERE event=$1 AND id='settlement:till'),'none')", fair); got != kept {
		t.Fatalf("the event keeps %q, want %q", got, kept)
	}
	f.event = fair
	f.atomic(f.app.syncEvent, "/api/online?event="+fair, request{Action: "Abschluss"})
}

// A till that paid for the event holds less than its takings. Only the cash
// that is left goes to the cashbook; what was paid stays posted in the event,
// covers its expenses there, and the event closes at zero.
func TestEventHandoverLeavesWhatTheTillPaid(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	const day, path = "2731-12-19", "/api/events/handover"
	number := func(n int64) *int64 { return &n }
	// Only the first handover is interrupted at every statement; the others run once.
	run := func(fn endpoint, path string, body any) any {
		t.Helper()
		result, err := f.request(t.Context(), fn, path, body)
		if err != nil {
			t.Fatal(err)
		}
		return result
	}
	year := run(a.years, "/api/years", fiscalYear{Name: "Synthetic till year", Starts: "2731-10-01", Ends: "2732-09-30"}).(fiscalYear)
	ledger := f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", year.ID)
	post := func(event string, ops ...op) {
		t.Helper()
		f.event = event
		run(a.syncEvent, "/api/online?event="+event, request{Ops: ops})
	}
	entry := func(kind string, n int64, v data) op {
		v.Label, v.Amount = "Synthetic "+kind, number(n)
		if v.Date == "" {
			v.Date = day
		}
		return op{ID: uuid(), Target: uuid(), Kind: kind, Data: v}
	}
	count := func(phase, wallet string, n int64) op {
		scope := "wallet"
		if wallet == "" {
			scope = "all"
		}
		return op{ID: uuid(), Target: countKey("count", wallet, phase), Kind: "count", Data: data{Label: phase, Date: day, Amount: number(n), Wallet: wallet, Phase: phase,
			Fields: map[string]string{"countMode": "amount", "countScope": scope}}}
	}
	till := op{Target: "till", Kind: "wallet", Data: data{Label: "Synthetic till", Date: day}}
	paid := func(n int64) op { return entry("expense", n, data{Method: "Bar", Wallet: "till", Account: "till"}) }
	started := 0
	start := func(ops ...op) string {
		t.Helper()
		started++
		id := run(a.events, "/api/events", event{Name: "Synthetic till " + strconv.Itoa(started), Year: year.ID, Starts: day, Ends: day}).(event).ID
		till.ID = uuid()
		post(id, append([]op{till}, ops...)...)
		return id
	}
	cents := func(query string, args ...any) int64 {
		t.Helper()
		n, err := strconv.ParseInt(f.value(query, args...), 10, 64)
		if err != nil {
			t.Fatal(err)
		}
		return n
	}
	linked := func(event string) int64 {
		return cents("SELECT coalesce(sum(amount),0)::text FROM wallet_receipt_links WHERE event=$1", event)
	}
	posting := func(event, target string) string {
		return f.value("SELECT coalesce((SELECT (data->>'Amount')||' '||(data->>'Label')||' '||(data->>'Reference')||coalesce(' '||nullif(data->>'Note',''),'') FROM entries WHERE event=$1 AND id=$2),'none')", event, target)
	}
	balance := func(event string) int64 {
		return cents(`SELECT coalesce(sum(CASE WHEN kind='income' THEN 1 WHEN kind='expense' THEN -1 ELSE 0 END*(data->>'Amount')::bigint),0)::text FROM entries WHERE event=$1`, event)
	}
	receiptAmount := func(id string) int64 {
		return cents("SELECT data->>'Amount' FROM entries WHERE event=$1 AND id=$2", ledger, id)
	}
	fresh := func(event string, counted, kept int64) eventHandover {
		return eventHandover{Event: event, Wallet: "till", Request: uuid(), Reason: "Handed over to the cashbook", Counted: counted, Kept: kept, Linked: linked(event),
			Label: "Handover synthetic till", Date: day}
	}
	// The next handover with a receipt a former one booked.
	adjust := func(event, receipt string, counted, kept int64) eventHandover {
		q := fresh(event, counted, kept)
		q.Label, q.Date, q.Receipt = "", "", receipt
		q.SourceRevision = cents("SELECT revision::text FROM entries WHERE event=$1 AND id=$2", ledger, receipt)
		q.Revision = cents("SELECT coalesce(max(revision),0)::text FROM wallet_receipt_links WHERE event=$1 AND receipt=$2", event, receipt)
		q.PostRevision = cents("SELECT coalesce(max(revision),0)::text FROM entries WHERE event=$1 AND id='settlement:till'", event)
		return q
	}
	refused := func(q eventHandover, reason string) {
		t.Helper()
		f.event = q.Event
		if _, err := f.request(t.Context(), a.handOverEvent, path, q); err == nil || !strings.Contains(err.Error(), reason) {
			t.Fatalf("the handover was refused with %v, want %q", err, reason)
		}
	}
	hand := func(q eventHandover) string {
		t.Helper()
		f.event = q.Event
		return run(a.handOverEvent, path, q).(map[string]string)["Receipt"]
	}

	// What the event list says an open event holds beside the cashbook.
	waiting := func(event string) string {
		t.Helper()
		for _, e := range run(a.events, "/api/events?overview=1&year="+year.ID, nil).([]listedEvent) {
			if e.ID == event && e.WaitingCents != nil {
				return strconv.FormatInt(*e.WaitingCents, 10)
			}
		}
		return "none"
	}

	// 200.00 taken, 50.00 of it paid out by the till: 150.00 is there to hand over, and the event closes with it.
	stand := start(count("Anfang", "till", 10000), paid(5000), count("Ende", "till", 25000))
	if got := waiting(stand); got != "15000" {
		t.Fatalf("before the handover the event holds %s", got)
	}
	refused(fresh(stand, 20000, 0), "The event changed")
	both := fresh(stand, 20000, 5000)
	both.Observe, both.ActualLabel, both.Close = true, "Observed balance after the handover", true
	both.Seen = cents("SELECT max(balance_order)::text FROM entries WHERE event=$1", stand)
	f.event = stand
	receipt := f.atomic(a.handOverEvent, path, both).(map[string]string)["Receipt"]
	if hand(both) != receipt {
		t.Fatal("the retried handover booked another receipt")
	}
	if got := receiptAmount(receipt); got != 15000 || linked(stand) != 15000 {
		t.Fatalf("handed over %d, allocated %d, want 15000", got, linked(stand))
	}
	if got := posting(stand, "settlement:till"); got != "5000 Bar settlement Synthetic till wallet-settlement" {
		t.Fatalf("the event keeps %q", got)
	}
	if balance(stand) != 0 || f.value("SELECT closed::text FROM events WHERE id=$1", stand) != "true" {
		t.Fatalf("the event did not close at zero: %d", balance(stand))
	}
	listed, err := f.request(t.Context(), a.events, "/api/events?overview=1&year="+year.ID, nil)
	if err != nil {
		t.Fatal(err)
	}
	totals := "missing"
	for _, e := range listed.([]listedEvent) {
		if e.ID == stand && e.ReceiptsCents != nil && e.PaidCents != nil {
			totals = strconv.FormatInt(*e.ReceiptsCents, 10) + " taken, " + strconv.FormatInt(*e.PaidCents, 10) + " paid"
		}
	}
	if totals != "20000 taken, 5000 paid" {
		t.Fatalf("the event list counts %s", totals)
	}
	if got := waiting(stand) + " " + waiting(ledger); got != "none none" {
		t.Fatalf("a closed event and the cashbook hold %s", got)
	}

	// Takings posted in full before are corrected to what stays. An expense by
	// bank transfer or without a wallet did not come out of the till.
	posted := entry("income", 20000, data{Method: "Bar", Wallet: "till", Account: "till", Reference: "wallet-settlement"})
	posted.Target = "settlement:till"
	fair := start(count("Anfang", "till", 10000), paid(5000), count("Ende", "till", 25000), posted,
		entry("expense", 900, data{Method: "Überweisung"}), entry("expense", 700, data{Method: "Bar"}))
	// Posted takings count once, beside the count they come from.
	if got := waiting(fair); got != "13400" {
		t.Fatalf("with its takings posted the event holds %s", got)
	}
	first := fresh(fair, 20000, 5000)
	first.PostRevision = 1
	receipt = hand(first)
	// The reason stays with the allocation; the posting says only that it was corrected.
	if got := posting(fair, "settlement:till"); receiptAmount(receipt) != 15000 || !strings.HasPrefix(got, "5000 ") || !strings.HasSuffix(got, " "+allocationNote) {
		t.Fatalf("handed over %d beside %q", receiptAmount(receipt), posting(fair, "settlement:till"))
	}
	// The two payments the till did not make are still in the event alone.
	if got := waiting(fair); got != "-1600" {
		t.Fatalf("after the handover the event holds %s", got)
	}
	// All wallets counted together, and a till without its closing count.
	if got := waiting(start(count("Anfang", "", 10000), paid(2000), count("Ende", "", 18000))) + " " + waiting(start(count("Anfang", "till", 10000))); got != "8000 0" {
		t.Fatalf("counted together and not counted yet: %s", got)
	}
	// A later expense out of the till leaves less cash: receipt and posting follow.
	post(fair, paid(1000))
	hand(adjust(fair, receipt, 20000, 6000))
	if receiptAmount(receipt) != 14000 || linked(fair) != 14000 || !strings.HasPrefix(posting(fair, "settlement:till"), "6000 ") {
		t.Fatalf("after a later expense: %d, %d, %q", receiptAmount(receipt), linked(fair), posting(fair, "settlement:till"))
	}
	// Cash booked into the till covers payments out of it first.
	post(fair, entry("income", 2500, data{Method: "Bar", Wallet: "till", Account: "till"}))
	hand(adjust(fair, receipt, 20000, 3500))
	if receiptAmount(receipt) != 16500 || !strings.HasPrefix(posting(fair, "settlement:till"), "3500 ") {
		t.Fatalf("after booked income: %d, %q", receiptAmount(receipt), posting(fair, "settlement:till"))
	}
	// A till that paid out all it took holds nothing to hand over: the handover is released.
	post(fair, paid(30000))
	hand(adjust(fair, receipt, 20000, 20000))
	if linked(fair) != 0 || receiptAmount(receipt) != 16500 || !strings.HasPrefix(posting(fair, "settlement:till"), "20000 ") {
		t.Fatalf("after the release: %d allocated, receipt %d, %q", linked(fair), receiptAmount(receipt), posting(fair, "settlement:till"))
	}
	nothing := fresh(fair, 20000, 20000)
	nothing.PostRevision = cents("SELECT revision::text FROM entries WHERE event=$1 AND id='settlement:till'", fair)
	refused(nothing, "Nothing is left to hand over")
	// Its takings are posted in the event as with any settlement, and it closes.
	empty := start(count("Anfang", "till", 0), paid(9000), count("Ende", "till", 0))
	refused(fresh(empty, 9000, 9000), "Nothing is left to hand over")
	all := entry("income", 9000, data{Method: "Bar", Wallet: "till", Account: "till", Reference: "wallet-settlement"})
	all.Target = "settlement:till"
	post(empty, all, entry("actual", 0, data{}))
	run(a.syncEvent, "/api/online?event="+empty, request{Action: "Abschluss"})
	// A receipt assigned by hand is released like one a handover booked.
	kiosk := start(count("Anfang", "till", 0), paid(9000), count("Ende", "till", 0))
	byHand := entry("income", 4000, data{Method: "Bar"})
	post(ledger, byHand)
	f.event = kiosk
	run(a.saveWalletLink, "/api/events/wallet-links", walletReceiptChange{Event: kiosk, Wallet: "till", Receipt: byHand.Target, Request: uuid(), SourceRevision: 1, Amount: 4000, Counted: 9000})
	hand(adjust(kiosk, byHand.Target, 9000, 9000))
	if linked(kiosk) != 0 || receiptAmount(byHand.Target) != 4000 || !strings.HasPrefix(posting(kiosk, "settlement:till"), "9000 ") {
		t.Fatalf("after releasing a typed receipt: %d allocated, receipt %d, %q", linked(kiosk), receiptAmount(byHand.Target), posting(kiosk, "settlement:till"))
	}

	// A receipt typed into the cashbook states the cash that was there; another allocated receipt counts towards it.
	market := start(count("Anfang", "till", 0), paid(2000), count("Ende", "till", 10000))
	share := entry("income", 3000, data{Method: "Bar"})
	gross := entry("income", 9000, data{Method: "Bar"})
	typed := entry("income", 7000, data{Method: "Bar"})
	post(ledger, share, gross, typed)
	f.event = market
	run(a.saveWalletLink, "/api/events/wallet-links", walletReceiptChange{Event: market, Wallet: "till", Receipt: share.Target, Request: uuid(), SourceRevision: 1, Amount: 3000, Counted: 12000})
	refused(adjust(market, gross.Target, 12000, 2000), "another amount than the cash")
	hand(adjust(market, typed.Target, 12000, 2000))
	if linked(market) != 10000 || !strings.HasPrefix(posting(market, "settlement:till"), "2000 ") || receiptAmount(typed.Target) != 7000 {
		t.Fatalf("with another receipt: %d allocated, %q", linked(market), posting(market, "settlement:till"))
	}

	// All wallets counted together: a cash expense without a wallet came out of them.
	loose := entry("expense", 4000, data{Method: "Bar"})
	fete := start(count("Anfang", "", 10000), loose, count("Ende", "", 26000))
	pooled := fresh(fete, 20000, 4000)
	pooled.Wallet = ""
	receipt = hand(pooled)
	if got := posting(fete, pooledSettlement); receiptAmount(receipt) != 16000 || got != "4000 Cash settlement for all wallets wallet-settlement-total" || balance(fete) != 0 {
		t.Fatalf("all wallets together: %d handed over, %q kept, balance %d", receiptAmount(receipt), got, balance(fete))
	}
	// It is settled with them, so it is corrected instead of removed.
	if _, err := f.request(t.Context(), a.changeEventEntry, "/api/events/entries", map[string]any{"Action": "remove", "Event": fete, "Target": loose.Target,
		"Request": uuid(), "Revision": 1, "Reason": "Synthetic removal"}); err == nil || !strings.Contains(err.Error(), "settled together") {
		t.Fatalf("a settled expense was removed: %v", err)
	}
	// Neither a transfer nor cash of another account is part of the takings.
	for _, v := range []data{{Method: "Überweisung"}, {Method: "Bar", Account: "office"}} {
		other := entry("expense", 500, v)
		post(fete, other)
		run(a.changeEventEntry, "/api/events/entries", map[string]any{"Action": "remove", "Event": fete, "Target": other.Target, "Request": uuid(), "Revision": 1, "Reason": "Synthetic removal"})
	}

	// A wallet name as long as allowed is cut in the description of its settlement.
	long := till.Data.Label
	till.Data.Label = strings.Repeat("ü", 200)
	parade := start(count("Anfang", "till", 0), paid(1000), count("Ende", "till", 2000))
	till.Data.Label = long
	hand(fresh(parade, 3000, 1000))
	if got := f.value("SELECT data->>'Label' FROM entries WHERE event=$1 AND id='settlement:till'", parade); chars(got) != 200 || !strings.HasPrefix(got, "Bar settlement ü") {
		t.Fatalf("the settlement is described as %q", got)
	}

	// An expense entered by mistake is corrected to nothing after the handover, and the handover follows it.
	mistaken := paid(2000)
	stall := start(count("Anfang", "till", 0), mistaken, count("Ende", "till", 10000))
	receipt = hand(fresh(stall, 12000, 2000))
	mistaken.ID, mistaken.Base = uuid(), 1
	mistaken.Data.Amount, mistaken.Data.Note = number(0), "Synthetic wrong purchase"
	post(stall, mistaken)
	hand(adjust(stall, receipt, 10000, 0))
	if receiptAmount(receipt) != 10000 || linked(stall) != 10000 || !strings.HasPrefix(posting(stall, "settlement:till"), "0 ") || balance(stall) != 0 {
		t.Fatalf("after the corrected expense: %d, %q, balance %d", receiptAmount(receipt), posting(stall, "settlement:till"), balance(stall))
	}
	f.reasonStaysWithAllocation()
}
