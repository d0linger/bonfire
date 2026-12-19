package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
)

// A booking moves from the cashbook into an event of the same year and back;
// an event without an opening balance of its own then closes from zero.
func TestCashbookBookingMovesIntoEvent(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	const date = "2078-05-01"
	year := f.atomic(a.years, "/api/years", fiscalYear{Name: "Synthetic move year", Starts: date, Ends: "2078-06-01"}).(fiscalYear)
	ledger := f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", year.ID)
	fair := f.atomic(a.events, "/api/events", event{Name: "Synthetic fair", Starts: date, Ends: date, Year: year.ID}).(event)
	f.event = ledger
	income := op{ID: uuid(), Target: uuid(), Kind: "income", Data: data{Label: "Synthetic collection", Date: date, Amount: amount(4200), Method: "Bar"}}
	f.atomic(a.syncEvent, "/api/online?event="+ledger, request{Ops: []op{income}})
	move := map[string]any{"Action": "move", "Event": ledger, "Target": income.Target, "Destination": fair.ID, "Request": uuid(), "Revision": 1, "Reason": "Belongs to the fair"}
	f.atomic(a.changeEventEntry, "/api/events/entries", move)
	if got := f.value("SELECT count(*)::text FROM entries WHERE event=$1 AND kind='income' AND data->>'Amount'='4200'", fair.ID); got != "1" {
		t.Fatalf("the booking did not arrive in the event: %s", got)
	}
	if got := f.value("SELECT count(*)::text FROM entries WHERE event=$1 AND id=$2", ledger, income.Target); got != "0" {
		t.Fatal("the booking stayed in the cashbook")
	}
	if got := f.value("SELECT count(*)::text FROM audit WHERE event=$1 AND action LIKE 'Umbuchung aus Veranstaltung · %'", fair.ID); got != "1" {
		t.Fatal("the move is missing from the event's audit trail")
	}
	// The event has no opening balance of its own and closes from zero.
	f.event = fair.ID
	observed := op{ID: uuid(), Target: uuid(), Kind: "actual", Data: data{Label: "Counted", Date: date, Amount: amount(4200)}}
	f.atomic(a.syncEvent, "/api/online?event="+fair.ID, request{Ops: []op{observed}})
	f.atomic(a.syncEvent, "/api/online?event="+fair.ID, request{Action: "Abschluss"})
	if got := f.value("SELECT closed::text FROM events WHERE id=$1", fair.ID); got != "true" {
		t.Fatalf("the event without an opening balance did not close: %s", got)
	}
}

// Anyone who keeps the books enters a new donor's date of birth with the
// donation; changing a stored one still needs donor access.
func TestNewDonorBirthWithoutDonorAccess(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	year := f.atomic(a.years, "/api/years", fiscalYear{Name: "Synthetic donor year", Starts: "2079-01-01", Ends: "2079-12-31"}).(fiscalYear)
	ledger := f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", year.ID)
	f.event = ledger
	send := func(ops ...op) error {
		raw, err := json.Marshal(request{Ops: ops})
		if err != nil {
			t.Fatal(err)
		}
		r := httptest.NewRequestWithContext(t.Context(), "POST", "/api/online?event="+ledger, bytes.NewReader(raw))
		r.AddCookie(&http.Cookie{Name: "bonfire_session", Value: f.cookie})
		r.Header.Set("X-Bonfire-Event", ledger)
		_, err = a.syncEvent(t.Context(), httptest.NewRecorder(), r)
		return err
	}
	donor := uuid()
	person := op{ID: uuid(), Target: donor, Kind: "contact", Data: data{Label: "Invented Donor", Date: "2079-03-01",
		Fields: map[string]string{"given": "Invented", "family": "Donor", "birth": "1970-01-01"}}}
	gift := op{ID: uuid(), Target: uuid(), Kind: "donation", Data: data{Label: "Synthetic gift", Date: "2079-03-01", Amount: amount(5000), Method: "Bar", Status: "Offen", Contact: donor}}
	if err := send(person, gift); err != nil {
		t.Fatal(err)
	}
	if got := f.value("SELECT data->'Fields'->>'birth' FROM directory WHERE id=$1", donor); got != "1970-01-01" {
		t.Fatalf("the new donor's date of birth was not kept: %q", got)
	}
	change := person
	change.ID, change.Base = uuid(), 1
	change.Data.Fields = map[string]string{"given": "Invented", "family": "Donor", "birth": "1971-01-01"}
	change.Data.Note = "Synthetic correction"
	if err := send(change); fmt.Sprint(err) != "Access to reporting data is required." {
		t.Fatalf("a stored date of birth changed without donor access: %v", err)
	}
}
