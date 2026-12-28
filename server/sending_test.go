package main

import (
	"errors"
	"testing"
)

// A note that a document was sent belongs to its original, a donation's as
// well as a sponsorship's. Its day may lie in a closed period or after the
// fiscal year: a receipt is often mailed, and noted, later.
func TestSendingNotes(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	const day, closed = "2203-12-20", "2203-12-21"
	year := f.atomic(a.years, "/api/years", fiscalYear{Name: "Synthetic mailing", Starts: "2203-01-01", Ends: "2203-12-31"}).(fiscalYear)
	f.event = f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", year.ID)
	save := func(o op) error {
		o.ID = uuid()
		_, err := f.request(t.Context(), a.syncEvent, "/api/online?event="+f.event, request{ReceiptOnly: true, Ops: []op{o}})
		return err
	}
	must := func(o op) {
		t.Helper()
		if err := save(o); err != nil {
			t.Fatalf("%s: %v", o.Data.Label, err)
		}
	}
	refused := func(o op) {
		t.Helper()
		if save(o) == nil {
			t.Fatalf("%s was saved", o.Data.Label)
		}
	}
	donation := op{Kind: "donation", Target: uuid(), Data: data{Label: "Synthetic donation", Date: day, Amount: amount(5000), Method: "Bar", Status: "Anonym"}}
	income := op{Kind: "income", Target: uuid(), Data: data{Label: "Synthetic income", Date: day, Amount: amount(700), Method: "Bar"}}
	must(donation)
	must(income)
	issued := func(subject op) string {
		return f.value(`INSERT INTO entries(event,id,revision,kind,data) VALUES($1,'original:'||$2,1,'original',
			jsonb_build_object('Label','Synthetic original','Reference',$2::text,'Number',7,'Date',$3::text)) RETURNING id`, f.event, subject.Target, day)
	}
	receipt, other := issued(donation), issued(income)
	note := func(label, original, way, status, date string, base int64) op {
		o := op{Kind: "dispatch", Target: "dispatch:" + original, Base: base, Data: data{Label: label, Reference: original, Status: status, Date: date, Note: "By post"}}
		if way != "" {
			o.Data.Fields = map[string]string{"way": way}
		}
		return o
	}
	f.value(`INSERT INTO period_closures(id,period_id,version,starts,ends,reviewer,snapshot,fiscal_year,source_event)
		VALUES(gen_random_uuid(),$1,1,$2::date,$2::date,'leitung','[]',$3,$4) RETURNING id::text`, uuid(), closed, year.ID, f.event)
	late := income
	late.Target, late.Data.Label, late.Data.Date = uuid(), "Income in the closed period", closed
	var problemOf problem
	if err := save(late); !errors.As(err, &problemOf) || problemOf.code != 409 {
		t.Fatalf("the closed period took a booking: %v", err)
	}
	must(note("Sent within the closed period", receipt, "post", "Extern versandt", closed, 0))
	refused(note("Sent and handed over at once", receipt, "hand", "Extern versandt", closed, 1))
	refused(note("Way unknown", receipt, "pigeon", "Extern versandt", closed, 1))
	must(note("Handed over after the year", receipt, "hand", "Extern übergeben", "2204-01-08", 1))
	must(note("Taken back", receipt, "", "Vermerk aufgehoben", "2204-01-09", 2))
	refused(note("Not issued", "original:"+uuid(), "post", "Extern versandt", day, 0))
	refused(note("No document for a recipient", other, "post", "Extern versandt", day, 0))
	if got := f.value("SELECT revision::text||' '||(data->>'Status') FROM entries WHERE event=$1 AND kind='dispatch'", f.event); got != "3 Vermerk aufgehoben" {
		t.Fatal(got)
	}
}
