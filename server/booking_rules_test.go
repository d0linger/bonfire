package main

import (
	"strings"
	"testing"
)

// A limit counts the characters people see, not their bytes.
func TestLimitsCountCharacters(t *testing.T) {
	entry := func(label, note string, base int64) op {
		return op{ID: uuid(), Seq: 1, Target: "entry", Kind: "income", Base: base, Data: data{Label: label, Note: note, Date: "2026-01-01", Amount: amount(1)}}
	}
	for _, c := range []struct {
		name  string
		entry op
		ok    bool
	}{
		{"200 umlauts", entry(strings.Repeat("ü", 200), "", 0), true},
		{"201 umlauts", entry(strings.Repeat("ü", 201), "", 0), false},
		{"a reason of two umlauts", entry("Synthetic", "äö", 1), false},
		{"a reason of three umlauts", entry("Synthetic", "äöü", 1), true},
		{"a reason of blanks", entry("Synthetic", " ä   ", 1), false},
	} {
		if err := validate(c.entry, false); (err == nil) != c.ok {
			t.Errorf("%s: %v", c.name, err)
		}
	}
}

func TestBookingRules(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	const day, before = "2703-05-02", "2703-05-01"
	year := f.atomic(a.years, "/api/years", fiscalYear{Name: "Booking rules", Starts: before, Ends: day}).(fiscalYear)
	workspace := f.atomic(a.events, "/api/events", event{Name: "Synthetic rules", Year: year.ID, Starts: before, Ends: day}).(event).ID
	refused := func(o op, want string) {
		t.Helper()
		if err := f.book(workspace, o); err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("%s %s: got %v, want %q", o.Kind, o.Target, err, want)
		}
	}
	corrected := func(o op, change func(*data)) op {
		o.ID, o.Base, o.Data.Note = uuid(), 1, "Synthetic correction"
		change(&o.Data)
		return o
	}

	// A withdrawn pledge keeps its payment and takes no other; next year does
	// not offer it again.
	pledge, kept := balanceEntry("sponsorship", day, 50000), balanceEntry("payment", day, 10000)
	kept.Data.Reference = pledge.Target
	f.mustBook(workspace, pledge, kept)
	f.mustBook(workspace, corrected(pledge, func(v *data) { v.Fields = map[string]string{"pledge": "Zurückgezogen"} }))
	second := balanceEntry("payment", day, 10000)
	second.Data.Reference = pledge.Target
	refused(second, "A withdrawn pledge receives no payment.")
	f.mustBook(workspace, corrected(kept, func(v *data) { v.Amount = amount(9000) }))
	tx, err := f.owner.Begin(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	// A device's outbox moves on with a conflict.
	if outcome, err := inspect(t.Context(), tx, device{Event: workspace}, second); err != nil || outcome != "Konflikt" {
		t.Errorf("a queued payment for a withdrawn pledge: %q, %v", outcome, err)
	}
	if err = tx.Rollback(t.Context()); err != nil {
		t.Fatal(err)
	}
	standing := balanceEntry("sponsorship", day, 70000)
	standing.Data.Label = "Synthetic standing pledge"
	f.mustBook(workspace, standing)
	const nextDay = "2703-05-03"
	nextYear := f.atomic(a.years, "/api/years", fiscalYear{Name: "Booking rules after", Starts: nextDay, Ends: nextDay}).(fiscalYear)
	again := f.atomic(a.events, "/api/events", event{Name: "Synthetic rules", Year: nextYear.ID, Starts: nextDay, Ends: nextDay}).(event).ID
	offer, err := f.request(t.Context(), a.sponsorRenewals, "/api/events/renewals?event="+again, nil)
	if err != nil {
		t.Fatal(err)
	}
	if list := offer.(map[string]any)["sponsors"].([]renewal); len(list) != 1 || list[0].Label != standing.Data.Label {
		t.Errorf("next year is offered %+v", list)
	}

	// A settlement keeps the date it has, or takes that of its closing count.
	count := func(phase, on string, cents int64) op {
		return op{ID: uuid(), Target: countKey("count", "till", phase), Kind: "count", Data: data{Label: phase, Date: on, Amount: amount(cents), Wallet: "till", Phase: phase,
			Fields: map[string]string{"countMode": "amount", "countScope": "wallet"}}}
	}
	f.mustBook(workspace, op{ID: uuid(), Target: "till", Kind: "wallet", Data: data{Label: "Synthetic till", Date: before}}, count("Anfang", before, 0), count("Ende", day, 5000))
	settled := op{ID: uuid(), Target: "settlement:till", Kind: "income", Data: data{Label: "Synthetic settlement", Date: day, Amount: amount(5000), Method: "Bar", Wallet: "till", Account: "till",
		Reference: "wallet-settlement", Pieces: map[string]int64{"5000": 1}, Fields: map[string]string{"countMode": "pieces"}}}
	f.mustBook(workspace, settled)
	refused(corrected(settled, func(v *data) { v.Date = before }), "The counts changed. Review the settlement again.")

	// Assigning a receipt reduces the settlement; its notes and coins no
	// longer add up to it and go.
	ledger := f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", year.ID)
	receipt := balanceEntry("income", day, 2000)
	receipt.Data.Method = "Bar"
	f.mustBook(ledger, receipt)
	f.atomic(a.saveWalletLink, "/api/events/wallet-links", walletReceiptChange{Event: workspace, Wallet: "till", Receipt: receipt.Target, Request: uuid(), Amount: 2000, Counted: 5000,
		SourceRevision: 1, PostRevision: 1, CorrectPosted: true, Reason: "Synthetic allocation"})
	if got := f.value(`SELECT concat(data->>'Amount',' ',coalesce(data->>'Pieces','none'),' ',coalesce(data->'Fields'->>'countMode','none')) FROM entries WHERE event=$1 AND id='settlement:till'`, workspace); got != "3000 none none" {
		t.Error("the settlement reads", got)
	}

	// With account assignment the missing account is named, not left as a conflict.
	f.event = ledger
	f.atomic(a.manage, "/api/manage", map[string]any{"Action": "accounts", "Accounts": true})
	if err = f.book(ledger, balanceEntry("income", day, 100)); err == nil || !strings.Contains(err.Error(), "Select an account for this entry.") {
		t.Error("an entry without its account:", err)
	}
}
