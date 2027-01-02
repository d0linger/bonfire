package main

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// What stands in for a lost receipt, or says that none is needed, is kept beside the booking: this stays as it is, and what
// was stated goes where the booking goes.
func TestOwnReceipts(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	const path, changes, day, lost = "/api/events/own-receipt", "/api/events/entries", "1979-03-02", "till receipt lost on the way"
	year := f.atomic(a.years, "/api/years", fiscalYear{Name: "Synthetic own receipts", Starts: "1979-01-01", Ends: "1979-12-31"}).(fiscalYear)
	fair := f.atomic(a.events, "/api/events", event{Name: "Synthetic own fair", Year: year.ID, Starts: "1979-06-01", Ends: "1979-06-02"}).(event).ID
	ledger := f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", year.ID)
	f.event = ledger
	f.atomic(a.manage, "/api/manage", map[string]any{"Action": "accounts", "Accounts": false})
	enter := func(kind, label, on string) string {
		t.Helper()
		id := uuid()
		f.mustBook(ledger, op{ID: uuid(), Target: id, Kind: kind, Data: data{Label: label, Date: on, Amount: amount(3680), Method: "Bar"}})
		return id
	}
	shown := func(workspace, booking string) ownReceipt {
		t.Helper()
		out, err := f.request(t.Context(), a.syncEvent, "/api/online?event="+workspace, request{})
		if err != nil {
			t.Fatal(err)
		}
		return out.(map[string]any)["ownReceipts"].(map[string]ownReceipt)[booking]
	}
	// From a page that shows what is stated by now.
	states := func(booking, proof, reason string) map[string]any {
		t.Helper()
		return map[string]any{"Event": ledger, "Booking": booking, "Proof": proof, "Reason": reason, "Was": shown(ledger, booking).At}
	}
	// What the page is told, without the time.
	told := func(workspace, booking string) string {
		t.Helper()
		one := shown(workspace, booking)
		if one.Proof == "" {
			return ""
		}
		if since := time.Since(one.At); since < 0 || since > time.Hour {
			t.Fatalf("stated at %s", one.At)
		}
		return one.Proof + " " + one.Reason + " " + one.By
	}
	by := " " + f.value("SELECT "+accountLabel+" FROM users u WHERE u.name='leitung'")
	kept := func(what, workspace, booking, want string) {
		t.Helper()
		if got := told(workspace, booking); got != want {
			t.Fatalf("%s: %q, want %q", what, got, want)
		}
	}
	logged := func(want string) {
		t.Helper()
		if got := f.value("SELECT coalesce(string_agg(action,', ' ORDER BY id),'') FROM audit WHERE event=$1 AND entity_type IS NULL AND action~'[Bb]eleg'", ledger); got != want {
			t.Fatalf("the log says %q, want %q", got, want)
		}
	}

	soap, fees := enter("expense", "Synthetic soap", day), enter("expense", "Synthetic bank charges", day)
	f.atomic(a.printSlips, "/api/slips", slipRequest{Event: ledger, Entries: []slipPrint{{ID: soap, Number: 1, Revision: 1}}})
	kept("before", ledger, soap, "")
	f.atomic(a.stateOwnReceipt, path, states(soap, "own", "  "+lost+" "))
	f.atomic(a.stateOwnReceipt, path, states(fees, "none", "On the bank statement"))
	kept("stated", ledger, soap, "own "+lost+by)
	kept("none needed", ledger, fees, "none On the bank statement"+by)
	// Sent again after a lost answer it says nothing new; a corrected reason does.
	at := f.value("SELECT recorded_at::text FROM own_receipts WHERE entry=$1", soap)
	f.atomic(a.stateOwnReceipt, path, states(soap, "own", lost))
	if again := f.value("SELECT recorded_at::text FROM own_receipts WHERE entry=$1", soap); again != at {
		t.Fatalf("stated again at %s, first at %s", again, at)
	}
	logged("Eigenbeleg ausgestellt, Kein Beleg nötig")
	f.atomic(a.stateOwnReceipt, path, states(soap, "own", "Not handed out"))
	kept("corrected", ledger, soap, "own Not handed out"+by)
	// The booking is the same as before, and so is its slip.
	if got := f.value("SELECT revision||' '||(SELECT count(*) FROM operations WHERE target=e.id)||' '||(SELECT p.revision FROM slip_prints p WHERE p.entry=e.id) FROM entries e WHERE id=$1", soap); got != "1 1 1" {
		t.Fatalf("revision, changes and printed slip of the booking: %s", got)
	}
	// The log names which of the two it is and by whom, never the reason.
	if got := f.value("SELECT string_agg(concat_ws(' ',action,changes#>>'{proof,old_value}',changes#>>'{proof,new_value}'),', ' ORDER BY id) FROM audit WHERE event=$1 AND entity_type='own_receipts'", ledger); got != "CREATE own, CREATE none, UPDATE" {
		t.Fatalf("the log has %q", got)
	}
	if n := f.value("SELECT count(*)::text FROM audit a WHERE a.event=$1 AND (strpos(a::text,$2)>0 OR strpos(a::text,'Not handed out')>0)", ledger, lost); n != "0" {
		t.Fatalf("%s lines of the log hold the reason", n)
	}

	// Taken back, its receipt is missing again.
	f.atomic(a.stateOwnReceipt, path, states(fees, "", ""))
	f.atomic(a.stateOwnReceipt, path, states(fees, "", ""))
	kept("taken back", ledger, fees, "")
	f.atomic(a.stateOwnReceipt, path, states(soap, "", ""))
	logged("Eigenbeleg ausgestellt, Kein Beleg nötig, Eigenbeleg ausgestellt, Beleg wieder nötig, Eigenbeleg entfernt")
	f.atomic(a.stateOwnReceipt, path, states(soap, "own", lost))

	for name, wrong := range map[string]struct {
		body map[string]any
		code int
		want string
	}{
		"another kind of proof": {states(soap, "lost", lost), 422, "Invalid input."},
		"no reason":             {states(soap, "own", "  x "), 422, "Enter the reason (3–200 characters)."},
		"two signs":             {states(soap, "own", "🚒🚒"), 422, "Enter the reason (3–200 characters)."},
		"a long reason":         {states(soap, "none", strings.Repeat("ä", 201)), 422, "Enter the reason (3–200 characters)."},
		"income":                {states(enter("income", "Synthetic income", day), "own", lost), 422, "Only the receipt of an expense can be replaced."},
		"no booking":            {states("no booking", "own", lost), 409, "This entry is no longer available."},
		"another workspace":     {map[string]any{"Event": fair, "Booking": soap, "Proof": "own", "Reason": lost}, 409, "This entry is no longer available."},
	} {
		t.Run(name, func(t *testing.T) { f.refused(wrong.code, wrong.want, a.stateOwnReceipt, path, wrong.body) })
	}

	// The signed sheet is attached like any receipt, and its reason can still be corrected. A booking with its receipt needs none.
	attach := func(booking string) {
		t.Helper()
		file, raw := uuid(), []byte("\xff\xd8\xffsigned")
		fields := map[string]string{"sha256": digestHex(raw), "size": fmt.Sprint(len(raw))}
		stored := map[string]string{"sha256": fields["sha256"], "size": fields["size"], "revision": "1"}
		f.mustBook(ledger, op{ID: uuid(), Target: file, Kind: "attachment", Data: data{Label: "Synthetic sheet", Date: day, Reference: booking, Filename: "own.jpg", Fields: fields}},
			op{ID: uuid(), Target: countKey("file", file, "1"), Kind: "attachment-file", Data: data{Label: "Synthetic sheet", Date: day, Reference: file, File: base64.StdEncoding.EncodeToString(raw), Fields: stored}})
	}
	signed := enter("expense", "Synthetic signed", day)
	const meanwhile, filed = "This was changed in the meantime. Look at it again.", "This booking has a receipt by now."
	before, first := states(signed, "none", "On the bank statement"), states(signed, "own", lost)
	f.atomic(a.stateOwnReceipt, path, first)
	attach(signed)
	// A page opened before that knows nothing of the sheet: what it says would take its name away. Sent again, the first says nothing new.
	f.refused(409, meanwhile, a.stateOwnReceipt, path, before)
	f.atomic(a.stateOwnReceipt, path, first)
	f.refused(409, filed, a.stateOwnReceipt, path, states(signed, "none", "On the bank statement"))
	older := states(signed, "", "")
	f.atomic(a.stateOwnReceipt, path, states(signed, "own", "Not handed out"))
	f.refused(409, meanwhile, a.stateOwnReceipt, path, older)
	kept("signed", ledger, signed, "own Not handed out"+by)
	reason := states(signed, "own", "No longer readable")
	f.atomic(a.stateOwnReceipt, path, states(signed, "", ""))
	f.refused(409, meanwhile, a.stateOwnReceipt, path, reason)
	f.refused(409, filed, a.stateOwnReceipt, path, states(signed, "own", lost))
	f.atomic(a.stateOwnReceipt, path, states(fees, "none", "On the bank statement"))
	attach(fees)
	kept("none needed until it came", ledger, fees, "")

	// Nobody has to send a receipt that is replaced, and one that came is looked at first.
	f.allowLinks(true)
	ask := func(booking string) string {
		t.Helper()
		raw, err := json.Marshal(f.atomic(a.askForReceipt, "/api/receipt-requests", map[string]any{"Event": ledger, "Booking": booking}))
		var made struct{ Secret string }
		if err != nil || json.Unmarshal(raw, &made) != nil || made.Secret == "" {
			t.Fatalf("the link: %s, %v", raw, err)
		}
		return made.Secret
	}
	rope, lamp := enter("expense", "Synthetic rope", day), enter("outlay", "Synthetic lamp", day)
	link := ask(rope)
	f.atomic(a.stateOwnReceipt, path, states(rope, "own", lost))
	if _, err := f.behind(link, nil); err != linkOver {
		t.Fatalf("the link of a replaced receipt: %v", err)
	}
	f.refused(409, "This booking has a receipt by now.", a.askForReceipt, "/api/receipt-requests", map[string]any{"Event": ledger, "Booking": rope})
	link = ask(lamp)
	if _, err := f.behind(link, map[string]any{"Name": "photo.jpg", "File": []byte("\xff\xd8\xffcame"), "Preview": []byte("\xff\xd8\xffsmall"), "Note": ""}); err != nil {
		t.Fatal(err)
	}
	f.refused(409, "The receipt has arrived. Look at it first.", a.stateOwnReceipt, path, states(lamp, "own", lost))

	// It goes along with a booking that is moved, and is there again once a deleted one is.
	f.atomic(a.changeEventEntry, changes, eventEntryChange{Event: ledger, Target: rope, Request: uuid(), Action: "move", Destination: fair, Reason: "Belongs there", Revision: 1})
	moved := f.value("SELECT id FROM entries WHERE event=$1 AND kind='expense'", fair)
	kept("moved", fair, moved, "own "+lost+by)
	kept("where it was", ledger, rope, "")
	removal := uuid()
	f.atomic(a.changeEventEntry, changes, eventEntryChange{Event: ledger, Target: soap, Request: removal, Action: "remove", Reason: "Entered twice", Revision: 1})
	kept("deleted", ledger, soap, "")
	back := f.atomic(a.returnBooking, "/api/events/removed", map[string]string{"Event": ledger, "Removal": removal}).(map[string]string)["ID"]
	kept("brought back", ledger, back, "own "+lost+by)
	if n := f.value("SELECT count(*)::text FROM own_receipts o WHERE NOT EXISTS(SELECT FROM entries e WHERE e.event=o.event AND e.id=o.entry)"); n != "0" {
		t.Fatalf("%s statements without their booking", n)
	}

	// An account that only reads is told and states nothing.
	cookie := secret()
	f.value("INSERT INTO users(name,password,role) VALUES('synthetic-reader-1979','unused','Read') RETURNING name")
	f.value("INSERT INTO sessions(token,username,expires) VALUES($1,'synthetic-reader-1979',now()+interval '1 hour') RETURNING username", hash(cookie))
	f.value("INSERT INTO grants_event(event,username) VALUES($1,'synthetic-reader-1979') RETURNING username", ledger)
	reads := func(fn endpoint, path string, body any) (any, error) {
		raw, err := json.Marshal(body)
		if err != nil {
			t.Fatal(err)
		}
		r := httptest.NewRequestWithContext(t.Context(), "POST", path, strings.NewReader(string(raw)))
		r.AddCookie(&http.Cookie{Name: "bonfire_session", Value: cookie})
		return fn(t.Context(), httptest.NewRecorder(), r)
	}
	if out, err := reads(a.syncEvent, "/api/online?event="+ledger, request{}); err != nil || out.(map[string]any)["ownReceipts"].(map[string]ownReceipt)[back].Reason != lost {
		t.Fatalf("a reading account is told %v, %v", out, err)
	}
	if _, err := reads(a.stateOwnReceipt, path, states(back, "", "")); err != (problem{403, bookkeepOnly}) {
		t.Fatalf("a reading account changed it: %v", err)
	}

	// An approved period and a closed workspace stay as they are.
	early, january := enter("expense", "Synthetic early", "1979-01-20"), balanceEntry("period", "1979-01-01", 0)
	january.Data.To = "1979-01-31"
	f.mustBook(ledger, balanceEntry("opening", "1979-01-01", 20000), balanceEntry("actual", "1979-01-31", 20000-3680), january)
	approve := func(action, reason string) {
		t.Helper()
		if _, err := f.request(t.Context(), a.manage, "/api/manage", map[string]string{"Action": action, "Target": january.Target, "Reason": reason}); err != nil {
			t.Fatal(err)
		}
	}
	approve("period-close", "")
	f.refused(409, inApprovedPeriod, a.stateOwnReceipt, path, states(early, "own", lost))
	approve("period-open", "A receipt is missing")
	f.atomic(a.stateOwnReceipt, path, states(early, "own", lost))
	if _, err := f.owner.Exec(t.Context(), "UPDATE event_records SET closed=true WHERE id=$1", ledger); err != nil {
		t.Fatal(err)
	}
	f.refused(403, "Entry is locked.", a.stateOwnReceipt, path, states(early, "", ""))
	kept("closed", ledger, early, "own "+lost+by)
}
