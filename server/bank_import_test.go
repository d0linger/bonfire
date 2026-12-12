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
}
