package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
)

// A booking moves from the cashbook into an event of the same year and back;
// an event without an opening balance of its own then closes from zero.
func TestCashbookBookingMovesIntoEvent(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	const date = "2083-05-01"
	year := f.atomic(a.years, "/api/years", fiscalYear{Name: "Synthetic move year", Starts: date, Ends: "2083-06-01"}).(fiscalYear)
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
	alone := op{ID: uuid(), Target: uuid(), Kind: "contact", Data: data{Label: "Invented Person", Date: "2079-03-01",
		Fields: map[string]string{"given": "Invented", "family": "Person", "birth": "1970-01-01"}}}
	if err := send(alone); fmt.Sprint(err) != "Access to reporting data is required." {
		t.Fatalf("a date of birth was stored without a donation: %v", err)
	}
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

// A printed slip keeps the number it stated; a booking entered later on an
// earlier day moves the number, and printing again records the new one.
func TestReceiptSlipNumbers(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	year := f.atomic(a.years, "/api/years", fiscalYear{Name: "Synthetic slip year", Starts: "2080-01-01", Ends: "2080-12-31"}).(fiscalYear)
	ledger := f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", year.ID)
	f.event = ledger
	later := op{ID: uuid(), Target: uuid(), Kind: "income", Data: data{Label: "Synthetic collection", Date: "2080-05-10", Amount: amount(5250), Method: "Bar"}}
	f.atomic(a.syncEvent, "/api/online?event="+ledger, request{Ops: []op{later}})
	print := func(number, revision int64) error {
		t.Helper()
		_, err := f.request(t.Context(), a.printSlips, "/api/slips", slipRequest{Event: ledger, Entries: []slipPrint{{ID: later.Target, Number: number, Revision: revision}}})
		return err
	}
	if err := print(1, 1); err != nil {
		t.Fatal(err)
	}
	earlier := op{ID: uuid(), Target: uuid(), Kind: "expense", Data: data{Label: "Synthetic candles", Date: "2080-05-01", Amount: amount(800), Method: "Bar"}}
	f.atomic(a.syncEvent, "/api/online?event="+ledger, request{Ops: []op{earlier}})
	view, err := f.request(t.Context(), a.syncEvent, "/api/online?event="+ledger, request{})
	if err != nil {
		t.Fatal(err)
	}
	if got := view.(map[string]any)["slips"].(map[string][2]int64)[later.Target]; got != [2]int64{1, 1} {
		t.Fatalf("the printed slip's number was not kept: %v", got)
	}
	// A slip made before the booking moved, or changed, is not recorded.
	for _, stale := range [][2]int64{{1, 1}, {2, 2}} {
		if err := print(stale[0], stale[1]); err == nil {
			t.Fatalf("a slip stating number %d of revision %d was recorded", stale[0], stale[1])
		}
	}
	if err := print(2, 1); err != nil {
		t.Fatal(err)
	}
	if got := f.value("SELECT number::text FROM slip_prints WHERE event=$1 AND entry=$2", ledger, later.Target); got != "2" {
		t.Fatal(got)
	}
	if _, err := f.request(t.Context(), a.printSlips, "/api/slips", slipRequest{Event: ledger, Entries: []slipPrint{{ID: "no-such-booking", Number: 1, Revision: 1}}}); err == nil {
		t.Fatal("a slip was printed for a booking that does not exist")
	}
}

// A period close takes an event's start as zero only when the period holds
// the event's whole history: an opening balance or a booking before the
// period still requires the opening.
func TestPeriodCloseNeedsEventHistory(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	for _, tc := range []struct {
		year  string
		early op
	}{
		{"2081", op{Kind: "opening", Data: data{Label: "Synthetic opening", Amount: amount(10000)}}},
		{"2082", op{Kind: "income", Data: data{Label: "Synthetic early income", Amount: amount(10000), Method: "Bar"}}},
	} {
		year := f.atomic(a.years, "/api/years", fiscalYear{Name: "Synthetic period year " + tc.year, Starts: tc.year + "-01-01", Ends: tc.year + "-12-31"}).(fiscalYear)
		ledger := f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", year.ID)
		fair := f.atomic(a.events, "/api/events", event{Name: "Synthetic period fair " + tc.year, Starts: tc.year + "-05-01", Ends: tc.year + "-05-31", Year: year.ID}).(event)
		entry := func(kind, day string, cents int64) op {
			return op{ID: uuid(), Target: uuid(), Kind: kind, Data: data{Label: "Synthetic " + kind, Date: tc.year + day, Amount: amount(cents)}}
		}
		for _, space := range []string{ledger, fair.ID} {
			f.event = space
			f.atomic(a.manage, "/api/manage", map[string]any{"Action": "accounts", "Accounts": false})
		}
		// Before the period the event held 100.00; the period itself shows
		// only the observed balance of zero.
		f.event = fair.ID
		tc.early.ID, tc.early.Target, tc.early.Data.Date = uuid(), uuid(), tc.year+"-05-01"
		f.atomic(a.syncEvent, "/api/online?event="+fair.ID, request{Ops: []op{tc.early}})
		f.atomic(a.syncEvent, "/api/online?event="+fair.ID, request{Ops: []op{entry("actual", "-05-31", 0)}})
		f.event = ledger
		period := entry("period", "-05-15", 0)
		period.Data.To = tc.year + "-05-31"
		f.atomic(a.syncEvent, "/api/online?event="+ledger, request{Ops: []op{entry("opening", "-05-15", 500), entry("actual", "-05-31", 500), period}})
		_, err := f.request(t.Context(), a.manage, "/api/manage", map[string]string{"Action": "period-close", "Target": period.Target})
		if err == nil || err.Error() != "An opening balance and complete observed balances are required." {
			t.Errorf("%s: a period without the event's earlier %s closed: %v", tc.year, tc.early.Kind, err)
		}
		if got := f.value("SELECT count(*)::text FROM period_closures WHERE fiscal_year=$1", year.ID); got != "0" {
			t.Errorf("%s: recorded %s period closures", tc.year, got)
		}
	}
}

// A wallet goes with its counts in one request, or nothing goes: a stale
// count keeps the wallet and the counts removed before it.
func TestWalletRemovalAtomic(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	year := f.atomic(a.years, "/api/years", fiscalYear{Name: "Synthetic wallet year", Starts: "2084-01-01", Ends: "2084-12-31"}).(fiscalYear)
	fair := f.atomic(a.events, "/api/events", event{Name: "Synthetic wallet fair", Starts: "2084-05-01", Ends: "2084-05-31", Year: year.ID}).(event)
	f.event = fair.ID
	f.atomic(a.manage, "/api/manage", map[string]any{"Action": "accounts", "Accounts": false})
	count := func(phase string, cents int64) op {
		return op{ID: uuid(), Target: countKey("count", "till", phase), Kind: "count", Data: data{Label: phase, Date: "2084-05-02", Amount: amount(cents), Wallet: "till", Phase: phase, Fields: map[string]string{"countMode": "amount", "countScope": "wallet"}}}
	}
	opening, closing := count("Anfang", 5000), count("Ende", 5000)
	f.atomic(a.syncEvent, "/api/online?event="+fair.ID, request{Ops: []op{{ID: uuid(), Target: "till", Kind: "wallet", Data: data{Label: "Synthetic till", Date: "2084-05-02"}}, opening, closing}})
	removal := func(stale int64) map[string]any {
		return map[string]any{"Action": "remove", "Event": fair.ID, "Target": "till", "Revision": 1, "Request": uuid(), "Reason": "Wallet not used",
			"With": []map[string]any{{"Target": opening.Target, "Revision": 1, "Request": uuid()}, {"Target": closing.Target, "Revision": stale, "Request": uuid()}}}
	}
	left := func() string {
		return f.value("SELECT count(*)::text FROM entries WHERE event=$1 AND (id='till' OR data->>'Wallet'='till')", fair.ID)
	}
	// Only the wallet's own counts and top-ups go with it, no booking on it.
	other := op{ID: uuid(), Target: uuid(), Kind: "income", Data: data{Label: "Synthetic income", Date: "2084-05-02", Amount: amount(100), Method: "Bar", Wallet: "till"}}
	f.atomic(a.syncEvent, "/api/online?event="+fair.ID, request{Ops: []op{other}})
	stray := removal(1)
	stray["With"] = append(stray["With"].([]map[string]any), map[string]any{"Target": other.Target, "Revision": 1, "Request": uuid()})
	if _, err := f.request(t.Context(), a.changeEventEntry, "/api/events/entries", stray); fmt.Sprint(err) != "Only a wallet's own entries or a booking's receipts are removed with it." {
		t.Fatalf("a booking on the wallet went with it: %v", err)
	}
	f.atomic(a.changeEventEntry, "/api/events/entries", map[string]any{"Action": "remove", "Event": fair.ID, "Target": other.Target, "Revision": 1, "Request": uuid(), "Reason": "Booked by mistake"})
	if _, err := f.request(t.Context(), a.changeEventEntry, "/api/events/entries", removal(2)); err == nil {
		t.Fatal("a removal with a stale count went through")
	}
	if got := left(); got != "3" {
		t.Fatalf("a refused removal left %s of the wallet's 3 entries", got)
	}
	f.atomic(a.changeEventEntry, "/api/events/entries", removal(1))
	if got := left(); got != "0" {
		t.Fatalf("the removal left %s of the wallet's entries", got)
	}
	// An entry is named only once in a request.
	if _, err := f.request(t.Context(), a.changeEventEntry, "/api/events/entries", map[string]any{"Action": "remove", "Event": fair.ID, "Target": opening.Target, "Revision": 1, "Request": uuid(), "Reason": "Again", "With": []map[string]any{{"Target": opening.Target, "Revision": 1, "Request": uuid()}}}); err == nil {
		t.Fatal("an entry named twice was accepted")
	}
}

// In total mode a move between accounts before the period changes no total:
// the event still starts at zero there.
func TestPeriodZeroStartAfterTotalMove(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	year := f.atomic(a.years, "/api/years", fiscalYear{Name: "Synthetic total move year", Starts: "2085-01-01", Ends: "2085-12-31"}).(fiscalYear)
	ledger := f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", year.ID)
	fair := f.atomic(a.events, "/api/events", event{Name: "Synthetic total move fair", Starts: "2085-05-01", Ends: "2085-05-31", Year: year.ID}).(event)
	entry := func(kind, day string, cents int64) op {
		return op{ID: uuid(), Target: uuid(), Kind: kind, Data: data{Label: "Synthetic " + kind, Date: "2085" + day, Amount: amount(cents)}}
	}
	for _, space := range []string{ledger, fair.ID} {
		f.event = space
		f.atomic(a.manage, "/api/manage", map[string]any{"Action": "accounts", "Accounts": false})
	}
	f.event = fair.ID
	move := entry("transfer", "-05-01", 10000)
	move.Data.Account, move.Data.To = "box", "safe"
	f.atomic(a.syncEvent, "/api/online?event="+fair.ID, request{Ops: []op{
		{ID: uuid(), Target: "box", Kind: "account", Data: data{Label: "Synthetic box", Date: "2085-05-01"}},
		{ID: uuid(), Target: "safe", Kind: "account", Data: data{Label: "Synthetic safe", Date: "2085-05-01"}},
		move, entry("actual", "-05-31", 0)}})
	f.event = ledger
	period := entry("period", "-05-15", 0)
	period.Data.To = "2085-05-31"
	f.atomic(a.syncEvent, "/api/online?event="+ledger, request{Ops: []op{entry("opening", "-05-15", 500), entry("actual", "-05-31", 500), period}})
	f.atomic(a.manage, "/api/manage", map[string]string{"Action": "period-close", "Target": period.Target})
}

// Anyone who keeps the books issues the original of a booking another account
// entered, from their own numbers; a second original of it is refused.
func TestOriginalByAnotherWriter(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	const day = "2471-04-01"
	year := f.atomic(a.years, "/api/years", fiscalYear{Name: "Synthetic original year", Starts: day, Ends: "2471-12-31"}).(fiscalYear)
	fair := f.atomic(a.events, "/api/events", event{Name: "Synthetic original fair", Starts: day, Ends: day, Year: year.ID}).(event)
	f.event = fair.ID
	const cashier = "original-cashier@example.invalid"
	f.atomic(a.editAdminUser, "/api/admin/users/edit", changeAccount{Action: "create", Login: cashier, Label: "Synthetic cashier", Role: roleWrite, Password: secret(), CurrentPassword: os.Getenv("BONFIRE_ADMIN_PASSWORD"), Events: []string{fair.ID}, Reason: "Synthetic shift"})
	cashierCookie := secret()
	f.value("INSERT INTO sessions(token,username,expires) VALUES($1,$2,now()+interval '1 hour') RETURNING username", hash(cashierCookie), cashier)
	path := "/api/online?event=" + fair.ID
	send := func(cookie string, body request) (map[string]any, error) {
		t.Helper()
		raw, err := json.Marshal(body)
		if err != nil {
			t.Fatal(err)
		}
		r := httptest.NewRequestWithContext(t.Context(), "POST", path, bytes.NewReader(raw))
		r.AddCookie(&http.Cookie{Name: "bonfire_session", Value: cookie})
		r.Header.Set("X-Bonfire-Event", fair.ID)
		out, err := a.syncEvent(t.Context(), httptest.NewRecorder(), r)
		if err != nil {
			return nil, err
		}
		return out.(map[string]any), nil
	}
	makeOp := func(kind string, d data) op { d.Date = day; return op{ID: uuid(), Target: uuid(), Kind: kind, Data: d} }
	contact := makeOp("contact", data{Label: "Synthetic sponsor", Address: "Fixture Street 1\n1000 Exampletown"})
	org := makeOp("organization", data{Label: "Synthetic brigade", Address: "Fixture Street 2\n1000 Exampletown", Fields: map[string]string{"IBAN": "AT000000000000000000", "holder": "Synthetic brigade", "legal": "Test statement"}})
	org.Target = "organization"
	sponsor := makeOp("sponsorship", data{Label: "Synthetic invoice", Amount: amount(10000), Contact: contact.Target, Fields: map[string]string{"service": "Synthetic service", "due": day}})
	// Only an administrator keeps the organization profile; the cashier enters the booking.
	if _, err := send(f.cookie, request{Ops: []op{org}}); err != nil {
		t.Fatal(err)
	}
	if _, err := send(cashierCookie, request{Ops: []op{contact, sponsor}}); err != nil {
		t.Fatal(err)
	}
	mine, err := send(f.cookie, request{})
	if err != nil {
		t.Fatal(err)
	}
	next := mine["nextNumber"].(int64)
	original := makeOp("original", data{Label: "Synthetic invoice", Reference: sponsor.Target, Number: next, Note: `{"profile":"invoice_transfer_a4"}`})
	original.Target = "original:" + sponsor.Target
	if _, err = send(f.cookie, request{Ops: []op{original}}); err != nil {
		t.Fatalf("the original of a booking another account entered was refused: %v", err)
	}
	theirs, err := send(cashierCookie, request{})
	if err != nil {
		t.Fatal(err)
	}
	again := makeOp("original", data{Label: "Synthetic invoice", Reference: sponsor.Target, Number: theirs["nextNumber"].(int64), Note: `{"profile":"invoice_transfer_a4"}`})
	again.Target = original.Target
	// Refused either way, as an error or a conflict; the count below decides.
	_, _ = send(cashierCookie, request{Ops: []op{again}})
	if after, err := send(cashierCookie, request{}); err != nil || after["nextNumber"].(int64) != theirs["nextNumber"].(int64) {
		t.Fatalf("the refused second original used up a number: %v", err)
	}
	if got := f.value("SELECT count(*)::text FROM entries WHERE event=$1 AND kind='original'", fair.ID); got != "1" {
		t.Fatalf("a booking has %s originals", got)
	}
	if got := f.value("SELECT (data->>'Number') FROM entries WHERE event=$1 AND id=$2", fair.ID, original.Target); got != fmt.Sprint(next) {
		t.Fatalf("the original's number changed to %s", got)
	}
	// The other account corrects the original, as the one who issued it could.
	correction := makeOp("original", data{Label: "Synthetic invoice", Reference: sponsor.Target, Number: theirs["nextNumber"].(int64), Note: `{"profile":"invoice_transfer_a4"}`,
		Fields: map[string]string{"previous": fmt.Sprint(next), "reason": "Synthetic correction"}})
	correction.Target = original.Target + ":after:" + fmt.Sprint(next)
	if _, err = send(cashierCookie, request{Ops: []op{correction}}); err != nil {
		t.Fatalf("another account could not correct the original: %v", err)
	}
	if got := f.value("SELECT count(*)::text FROM originals WHERE event=$1 AND previous_number=$2", fair.ID, next); got != "1" {
		t.Fatalf("the correction was not issued: %s", got)
	}
}
