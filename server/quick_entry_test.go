package main

import (
	"errors"
	"testing"
)

// A booking, its new contact and its receipt go out as one request: all of
// them are stored or, with one refused, none. Interrupted at any statement
// and sent again unchanged, they are stored once.
func TestBookingWithContactAndReceiptIsOneSave(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	year := f.atomic(a.years, "/api/years", fiscalYear{Name: "Synthetic one save", Starts: "2091-01-01", Ends: "2091-12-31"}).(fiscalYear)
	ledger := f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", year.ID)
	f.event = ledger
	// The smallest file the server takes for a JPEG.
	raw := []byte{0xff, 0xd8, 0xff, 0xd9}
	const encoded, date = "/9j/2Q==", "2091-05-01"
	entry := func(name string, digest string) (request, string) {
		contact, booking, document := uuid(), uuid(), uuid()
		return request{ReceiptOnly: true, Ops: []op{
			{ID: uuid(), Target: contact, Kind: "contact", Data: data{Label: name, Date: date}},
			{ID: uuid(), Target: booking, Kind: "expense", Data: data{Label: "Expense of " + name, Date: date, Amount: amount(4820), Contact: contact}},
			{ID: uuid(), Target: document, Kind: "attachment", Data: data{Label: "Expense of " + name, Date: date, Reference: booking, Filename: "till.jpg", Fields: map[string]string{"sha256": digest, "size": "4"}}},
			{ID: uuid(), Target: countKey("file", document, "1"), Kind: "attachment-file", Data: data{Label: "Expense of " + name, Date: date, Reference: document, File: encoded, Fields: map[string]string{"sha256": digest, "size": "4", "revision": "1"}}},
		}}, booking
	}
	stored := func(booking string) string {
		return f.value(`SELECT (SELECT count(*) FROM entries WHERE id=$1)||' '||(SELECT count(*) FROM entries WHERE kind='attachment' AND data->>'Reference'=$1 AND data->>'File'=$2)||' '||
			(SELECT count(*) FROM directory d JOIN entries e ON e.data->>'Contact'=d.id WHERE e.id=$1)`, booking, encoded)
	}
	path := "/api/online?event=" + ledger
	good, booking := entry("Synthetic supplier", digestHex(raw))
	f.atomic(a.syncEvent, path, good)
	if got := stored(booking); got != "1 1 1" {
		t.Fatalf("booking, receipt and contact: %s, want one of each", got)
	}
	// The same request once more, as after a lost answer.
	f.atomic(a.syncEvent, path, good)
	if got := stored(booking); got != "1 1 1" {
		t.Fatalf("sent again: %s, want one of each", got)
	}
	// A receipt that is not the file it names takes the booking and the contact back.
	bad, refused := entry("Synthetic refusal", digestHex([]byte("another file")))
	before := f.snapshot()
	if _, err := f.request(t.Context(), a.syncEvent, path, bad); err == nil {
		t.Fatal("a receipt with a wrong checksum was accepted")
	}
	if got := stored(refused); got != "0 0 0" {
		t.Fatalf("a refused receipt left something behind: %s", got)
	}
	for table, was := range before {
		if table != "sessions" && f.snapshot()[table] != was {
			t.Fatalf("a refused receipt changed %s", table)
		}
	}
}

// Tabs share one session. A page opened in one account's sign-in neither saves,
// looks up nor reads anything once another account signed in beside it.
func TestPageOfAnotherSignInIsRefused(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	year := f.atomic(a.years, "/api/years", fiscalYear{Name: "Synthetic two tabs", Starts: "2092-01-01", Ends: "2092-12-31"}).(fiscalYear)
	f.event = f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", year.ID)
	path := "/api/online?event=" + f.event
	const own = "leitung"
	save := request{ReceiptOnly: true, Ops: []op{{ID: uuid(), Target: uuid(), Kind: "expense", Data: data{Label: "Synthetic", Date: "2092-05-01", Amount: amount(100)}}}}
	before := f.value("SELECT count(*)::text FROM operations")
	for name, body := range map[string]request{"save": save, "lookup": {CheckOperation: save.Ops[0].ID}, "reading": {}} {
		body.Actor = own + " before"
		_, err := f.request(t.Context(), a.syncEvent, path, body)
		var refused problem
		if !errors.As(err, &refused) || refused.code != 401 {
			t.Errorf("%s of another sign-in: %v, want 401", name, err)
		}
	}
	if now := f.value("SELECT count(*)::text FROM operations"); now != before {
		t.Fatalf("operations: %s, want %s", now, before)
	}
	save.Actor = own
	f.atomic(a.syncEvent, path, save)
}
