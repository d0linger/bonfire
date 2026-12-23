package main

import (
	"encoding/base64"
	"errors"
	"testing"
)

// Two statements covering the same days carry the same bank line under
// different sources. The line is booked once; the same reference on another
// account carries another mark and is booked as well.
func TestBankLineIsImportedOnce(t *testing.T) {
	f := newTxFixture(t)
	day := "2868-03-10"
	year := f.atomic(f.app.years, "/api/years", fiscalYear{Name: "Bank line test", Starts: day, Ends: day}).(fiscalYear)
	f.event = f.value("SELECT id::text FROM events WHERE general_ledger AND fiscal_year=$1", year.ID)
	path := "/api/online?event=" + f.event
	post := func(operations ...op) error {
		_, err := f.request(t.Context(), f.app.syncEvent, path, request{Ops: operations})
		return err
	}
	statement := func(name string) op {
		raw := []byte("Synthetic statement " + name + " " + uuid())
		digest := digestHex(raw)
		return op{ID: uuid(), Kind: "import-source", Target: "source:" + digest, Data: data{
			Date: day, Label: "Synthetic statement", Reference: digest, Filename: "statement.xml", Status: "Bank",
			File: base64.StdEncoding.EncodeToString(raw),
		}}
	}
	line := func(source op, row, mark string) op {
		return op{ID: uuid(), Kind: "income", Target: "import:" + source.Data.Reference + ":" + row, Data: data{
			Date: day, Label: "Sample donor · Donation", Amount: amount(5000), Method: "Überweisung", Reference: source.Target,
			Note: "Received by transfer", Fields: map[string]string{"sheet": "Bank", "cell": row, "bankMark": mark},
		}}
	}
	march, april := statement("March"), statement("April")
	if err := post(march, april); err != nil {
		t.Fatal(err)
	}
	if err := post(line(march, "3", "ref:SYN-1")); err != nil {
		t.Fatal(err)
	}
	err := post(line(april, "1", "ref:SYN-1"))
	var p problem
	if !errors.As(err, &p) || p.code != 409 {
		t.Fatalf("the same bank line from the next statement was not refused: %v", err)
	}
	if err := post(line(april, "1", "ref:account-b:SYN-1")); err != nil {
		t.Fatalf("the same reference on another account was refused: %v", err)
	}
	if got := f.value(`SELECT count(*)::text FROM entries WHERE event=$1 AND kind='income' AND data->'Fields'->>'bankMark' LIKE 'ref:%SYN-1'`, f.event); got != "2" {
		t.Fatalf("expected one booking per account, got %s", got)
	}
	// A line from a bank statement is recorded under its mark; one without is
	// refused, so a later statement cannot post it again.
	if err := post(line(april, "7", "")); !errors.As(err, &p) || p.code != 409 {
		t.Fatalf("a bank line without its mark was imported: %v", err)
	}
	// A line imported before the cashbook kept accounts is found by the mark
	// it had then; two accounts' lines never meet in that mark.
	legacy := func(source op, row, mark, before string) op {
		o := line(source, row, mark)
		o.Data.Fields["bankLegacy"] = before
		return o
	}
	if err := post(line(march, "8", "ref:SYN-L")); err != nil {
		t.Fatal(err)
	}
	if err := post(legacy(april, "8", "ref:account-a:SYN-L", "ref:SYN-L")); !errors.As(err, &p) || p.code != 409 {
		t.Fatalf("a line recorded before accounts were kept was imported again: %v", err)
	}
	for _, o := range []op{legacy(april, "9", "ref:account-a:SYN-M", "ref:SYN-M"), legacy(april, "10", "ref:account-b:SYN-M", "ref:SYN-M")} {
		if err := post(o); err != nil {
			t.Fatalf("%s was refused: %v", o.Data.Fields["bankMark"], err)
		}
	}
	// A correction keeps the old mark, sent or not.
	var keptRevision int64
	kept := legacy(april, "9", "ref:account-a:SYN-M", "ref:SYN-M")
	if err := f.owner.QueryRow(t.Context(), "SELECT revision FROM entries WHERE event=$1 AND id=$2", f.event, kept.Target).Scan(&keptRevision); err != nil {
		t.Fatal(err)
	}
	delete(kept.Data.Fields, "bankLegacy")
	kept.Base, kept.Data.Note = keptRevision, "Received by transfer, noted again"
	if err := post(kept); err != nil {
		t.Fatalf("a correction of an imported line was refused: %v", err)
	}
	if got := f.value(`SELECT coalesce(data->'Fields'->>'bankLegacy','') FROM entries WHERE event=$1 AND id=$2`, f.event, kept.Target); got != "ref:SYN-M" {
		t.Fatalf("a correction dropped the old mark: %q", got)
	}
	// The same line sent with its old mark alone, from a page still open from
	// before, is found under the mark it had then.
	if err := post(line(april, "11", "ref:SYN-M")); !errors.As(err, &p) || p.code != 409 {
		t.Fatalf("a line imported on an account was imported again under its old mark: %v", err)
	}
	// A line skipped or matched from one statement is not imported, skipped
	// or matched again from the next; an imported one is not skipped.
	skip := func(source op, row, mark string) op {
		return op{ID: uuid(), Kind: "source-question", Target: "skip:" + source.Data.Reference + ":" + row, Data: data{
			Date: day, Label: "Not imported", Reference: "row " + row, Status: "Resolved", Note: "Paid in cash already",
			Fields: map[string]string{"sheet": "Bank", "bankMark": mark},
		}}
	}
	if err := post(skip(march, "4", "ref:SYN-2")); err != nil {
		t.Fatal(err)
	}
	for _, again := range []op{line(april, "2", "ref:SYN-2"), skip(april, "2", "ref:SYN-2"), skip(april, "3", "ref:SYN-1")} {
		if err := post(again); !errors.As(err, &p) || p.code != 409 {
			t.Fatalf("a line recorded before was taken again as %s: %v", again.Kind, err)
		}
	}
	// A correction of the skip keeps its mark, so the line stays taken; it
	// may neither change the mark nor add one to a question that had none.
	skipped := skip(march, "4", "ref:SYN-2")
	revision := func(target string) int64 {
		var rev int64
		if err := f.owner.QueryRow(t.Context(), "SELECT revision FROM entries WHERE event=$1 AND id=$2", f.event, target).Scan(&rev); err != nil {
			t.Fatal(err)
		}
		return rev
	}
	corrected := op{ID: uuid(), Kind: "source-question", Target: skipped.Target, Base: revision(skipped.Target), Data: data{
		Date: day, Label: "Not imported", Reference: "row 4", Status: "Resolved", Note: "Paid in cash already, noted again",
		Fields: map[string]string{"sheet": "Bank"},
	}}
	if err := post(corrected); err != nil {
		t.Fatalf("a correction of the skip was refused: %v", err)
	}
	if got := f.value(`SELECT data->'Fields'->>'bankMark' FROM entries WHERE event=$1 AND id=$2`, f.event, skipped.Target); got != "ref:SYN-2" {
		t.Fatalf("the correction dropped the mark: %q", got)
	}
	if err := post(line(april, "5", "ref:SYN-2")); !errors.As(err, &p) || p.code != 409 {
		t.Fatalf("the line of a corrected skip was imported again: %v", err)
	}
	changed := corrected
	changed.ID, changed.Base = uuid(), revision(skipped.Target)
	changed.Data.Fields = map[string]string{"sheet": "Bank", "bankMark": "ref:SYN-9"}
	if err := post(changed); !errors.As(err, &p) || p.code != 422 {
		t.Fatalf("a correction changed the mark: %v", err)
	}
	plain := op{ID: uuid(), Kind: "source-question", Target: "question:" + uuid(), Data: data{
		Date: day, Label: "Open question", Reference: "row 9", Status: "Open",
	}}
	if err := post(plain); err != nil {
		t.Fatal(err)
	}
	added := plain
	added.ID, added.Base = uuid(), revision(plain.Target)
	added.Data.Status, added.Data.Note = "Resolved", "Matched by hand"
	added.Data.Fields = map[string]string{"bankMark": "ref:SYN-1"}
	if err := post(added); !errors.As(err, &p) || p.code != 422 {
		t.Fatalf("a correction added a mark: %v", err)
	}
}

// A booking takes one matched bank line per account. A second line matched to
// it, from another tab say, is refused; the other account's side of a
// transfer is not. A match recorded before the cashbook kept accounts holds
// the booking on every account, and a correction cannot move a match onto a
// booking another line holds.
func TestBankMatchOncePerBookingAndAccount(t *testing.T) {
	f := newTxFixture(t)
	day := "2869-03-10"
	year := f.atomic(f.app.years, "/api/years", fiscalYear{Name: "Bank match test", Starts: day, Ends: day}).(fiscalYear)
	f.event = f.value("SELECT id::text FROM events WHERE general_ledger AND fiscal_year=$1", year.ID)
	path := "/api/online?event=" + f.event
	post := func(operations ...op) error {
		_, err := f.request(t.Context(), f.app.syncEvent, path, request{Ops: operations})
		return err
	}
	booking := func() op {
		return op{ID: uuid(), Kind: "income", Target: uuid(), Data: data{Date: day, Label: "Sample transfer", Amount: amount(1000), Method: "Überweisung"}}
	}
	transfer, earlier, charge, order := booking(), booking(), booking(), booking()
	if err := post(transfer, earlier, charge, order); err != nil {
		t.Fatal(err)
	}
	match := func(to op, mark, account string) op {
		fields := map[string]string{"sheet": "Bank", "bankMark": mark}
		if account != "" {
			fields["bankAccount"] = account
		}
		return op{ID: uuid(), Kind: "source-question", Target: "match:" + uuid(), Data: data{
			Date: day, Label: "Matched", Reference: to.Target, Status: "Resolved", Note: "Matched to the booking", Fields: fields,
		}}
	}
	var p problem
	held, unnamed := match(earlier, "ref:SYN-12", ""), match(charge, "ref:account-a:NOTPROVIDED", "account-a")
	for _, c := range []struct {
		match op
		taken bool
	}{
		{match(transfer, "ref:account-a:SYN-7", "account-a"), false},
		{match(transfer, "ref:account-a:SYN-8", "account-a"), true},
		{match(transfer, "ref:account-b:SYN-9", "account-b"), false},
		{match(transfer, "ref:SYN-10", ""), true},
		{held, false},
		{match(earlier, "ref:account-a:SYN-11", "account-a"), true},
		// The word for a missing reference names no line and holds no booking.
		{unnamed, false},
		{match(charge, "line:synthetic-1", "account-a"), false},
		{match(charge, "line:synthetic-2", "account-a"), true},
		// A bank's own reference that ends in the word holds it.
		{match(order, "ref:account-a:SYN:NOTPROVIDED", "account-a"), false},
		{match(order, "line:synthetic-3", "account-a"), true},
	} {
		err := post(c.match)
		if refused := errors.As(err, &p) && p.code == 409; refused != c.taken || (!c.taken && err != nil) {
			t.Fatalf("%s on %q: %v", c.match.Data.Fields["bankMark"], c.match.Data.Fields["bankAccount"], err)
		}
	}
	var revision int64
	if err := f.owner.QueryRow(t.Context(), "SELECT revision FROM entries WHERE event=$1 AND id=$2", f.event, held.Target).Scan(&revision); err != nil {
		t.Fatal(err)
	}
	moved := held
	moved.ID, moved.Base = uuid(), revision
	moved.Data.Reference, moved.Data.Note = transfer.Target, "Matched to the other booking"
	if err := post(moved); !errors.As(err, &p) || p.code != 409 {
		t.Fatalf("a correction moved a match onto a booking another line holds: %v", err)
	}
	// Also one whose booking another line has taken since.
	for _, kept := range []op{held, unnamed} {
		kept.ID, kept.Base = uuid(), revision
		kept.Data.Note = "Matched to the booking, noted again"
		if err := post(kept); err != nil {
			t.Fatalf("a correction of the match note was refused: %v", err)
		}
	}
}
