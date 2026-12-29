package main

import (
	"encoding/json"
	"errors"
	"os"
	"testing"
)

// The page checks the same table (tests/pay-code.test.mjs).
func TestPossibleIBAN(t *testing.T) {
	raw, err := os.ReadFile("../tests/iban-vectors.json")
	if err != nil {
		t.Fatal(err)
	}
	var vectors []struct {
		IBAN     string
		Possible bool
	}
	if err = json.Unmarshal(raw, &vectors); err != nil {
		t.Fatal(err)
	}
	countries := map[string]bool{}
	for _, v := range vectors {
		if got := possibleIBAN(v.IBAN); got != v.Possible {
			t.Errorf("%q: got %v", v.IBAN, got)
		} else if got {
			countries[v.IBAN[:2]] = true
		}
	}
	for country := range ibanLengths {
		if !countries[country] {
			t.Errorf("the table has no account of %s", country)
		}
	}
	// It is kept plain: the page takes the spaces out before it saves.
	for _, typed := range []string{"AT61 1904 3002 3457 3201", "at611904300234573201", "AT611904300234573201\n"} {
		if possibleIBAN(typed) {
			t.Errorf("%q passed as it is", typed)
		}
	}
}

// An account number is refused where it cannot be right, reaches only accounts
// that keep the books, and the last one a contact was paid to is found in every
// workspace.
func TestAccountAPaymentGoesTo(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	const first, second, day = "AT611904300234573201", "DE89370400440532013000", "2201-03-01"
	year := f.atomic(a.years, "/api/years", fiscalYear{Name: "Synthetic payees", Starts: "2201-01-01", Ends: "2201-12-31"}).(fiscalYear)
	next := f.atomic(a.years, "/api/years", fiscalYear{Name: "Synthetic payees later", Starts: "2202-01-01", Ends: "2202-12-31"}).(fiscalYear)
	ledger := f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", year.ID)
	later := f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", next.ID)
	save := func(event string, ops ...op) error {
		f.event = event
		for i := range ops {
			ops[i].ID = uuid()
		}
		_, err := f.request(t.Context(), a.syncEvent, "/api/online?event="+event, request{ReceiptOnly: true, Ops: ops})
		return err
	}
	supplier, other, bill := uuid(), uuid(), uuid()
	account := func(iban string) map[string]string { return map[string]string{"iban": iban} }
	// A contact, an invoice and an expense each refuse a wrong number, naming its field.
	for kind, v := range map[string]data{
		"contact": {Label: "Synthetic misprint", Date: day, Fields: account("AT611904300234573202")},
		"bill":    {Label: "Synthetic misprint", Date: day, Amount: amount(100), Fields: account("AT61 1904 3002 3457 3201")},
		"expense": {Label: "Synthetic misprint", Date: day, Amount: amount(100), Method: "Überweisung", Fields: account("AT")},
	} {
		var named fieldProblem
		if err := save(ledger, op{Kind: kind, Target: uuid(), Data: v}); !errors.As(err, &named) || named.field != "field_iban" || named.key != "iban_invalid" {
			t.Errorf("%s: %v", kind, err)
		}
	}
	if err := save(ledger,
		op{Kind: "contact", Target: supplier, Data: data{Label: "Synthetic hose supplier", Date: day, Fields: account(first)}},
		op{Kind: "contact", Target: other, Data: data{Label: "Synthetic pump supplier", Date: day}},
		op{Kind: "bill", Target: bill, Data: data{Label: "Synthetic hoses", Date: day, Amount: amount(5000), Contact: supplier, Fields: account(second)}}); err != nil {
		t.Fatal(err)
	}
	last := func(contact string) string {
		t.Helper()
		out, err := f.request(t.Context(), a.lastTransfer, "/api/contacts/last-transfer?contact="+contact, nil)
		if err != nil {
			t.Fatal(err)
		}
		raw, _ := json.Marshal(out)
		return string(raw)
	}
	if got := last(supplier); got != `{"iban":"","date":""}` {
		t.Fatalf("before any payment: %s", got)
	}
	pay := func(event, date, iban, contact string) {
		t.Helper()
		v := data{Label: "Synthetic payment", Date: date, Amount: amount(100), Contact: contact, Method: "Überweisung"}
		if iban != "" {
			v.Fields = account(iban)
		}
		if err := save(event, op{Kind: "expense", Target: uuid(), Data: v}); err != nil {
			t.Fatal(err)
		}
	}
	// The latest day counts, in whichever year; of one day the payment entered
	// last. One without an account, and another contact's, say nothing.
	pay(later, "2202-02-01", first, supplier)
	pay(ledger, "2201-06-01", second, supplier)
	if got := last(supplier); got != `{"iban":"`+first+`","date":"2202-02-01"}` {
		t.Fatalf("the latest day: %s", got)
	}
	pay(later, "2202-02-01", second, supplier)
	pay(later, "2202-05-01", "", supplier)
	pay(later, "2202-06-01", first, other)
	if got := last(supplier); got != `{"iban":"`+second+`","date":"2202-02-01"}` {
		t.Fatalf("of one day: %s", got)
	}
	// A cash payment goes to no account, whatever it names.
	if err := save(later, op{Kind: "expense", Target: uuid(), Data: data{Label: "Synthetic cash payment", Date: "2202-07-01", Amount: amount(100), Contact: supplier, Method: "Bar", Fields: account(first)}}); err != nil {
		t.Fatal(err)
	}
	if got := last(supplier); got != `{"iban":"`+second+`","date":"2202-02-01"}` {
		t.Fatalf("a cash payment: %s", got)
	}
	// What was paid to a duplicate counts for the contact it was merged into.
	kept := uuid()
	if err := save(ledger, op{Kind: "contact", Target: kept, Data: data{Label: "Synthetic hose supplier kept", Date: day}}); err != nil {
		t.Fatal(err)
	}
	if _, err := f.owner.Exec(t.Context(), "UPDATE directory SET data=jsonb_set(data,'{Fields,mergedInto}',to_jsonb($1::text)) WHERE id=$2", kept, supplier); err != nil {
		t.Fatal(err)
	}
	if got := last(kept); got != `{"iban":"`+second+`","date":"2202-02-01"}` {
		t.Fatalf("after a merge: %s", got)
	}
	// Whose account a payment goes to concerns those who pay.
	for _, kind := range []string{"contact", "bill", "expense"} {
		for role, want := range map[string]string{"Admin": first, "Write": first, "Read": ""} {
			seen := data{Label: "Synthetic", Fields: account(first)}
			if projectData(&seen, kind, device{Role: role, Donor: true}); seen.Fields["iban"] != want {
				t.Errorf("%s sees %q of a %s", role, seen.Fields["iban"], kind)
			}
		}
	}
	reader, token := "iban-reader-"+uuid()[:8], secret()
	f.value("INSERT INTO users(name,password,role) VALUES($1,'unused','Read') RETURNING name", reader)
	f.value("INSERT INTO sessions(token,username,expires) VALUES($1,$2,now()+interval '1 hour') RETURNING username", hash(token), reader)
	f.cookie = token
	var refused problem
	if _, err := f.request(t.Context(), a.lastTransfer, "/api/contacts/last-transfer?contact="+supplier, nil); !errors.As(err, &refused) || refused.code != 403 {
		t.Errorf("a Read account asked: %v", err)
	}
}
