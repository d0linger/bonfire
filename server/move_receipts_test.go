package main

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"slices"
	"strings"
	"testing"
)

// A booking moves together with its receipts, whose files go with them: they open where the booking is now, also
// once the event it came from is deleted. An event whose bookings have receipts is cleared like any other.
func TestReceiptsMoveWithTheirBooking(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	const day = "2851-05-02"
	year := f.atomic(a.years, "/api/years", fiscalYear{Name: "Synthetic removal van", Starts: "2851-01-01", Ends: "2851-12-31"}).(fiscalYear)
	ledger := f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", year.ID)
	f.event = ledger
	f.atomic(a.manage, "/api/manage", map[string]any{"Action": "accounts", "Accounts": false})
	place := func(name string) string {
		return f.atomic(a.events, "/api/events", event{Name: "Synthetic " + name, Starts: day, Ends: day, Year: year.ID}).(event).ID
	}
	fair, dance := place("fair"), place("dance")
	const entries = "/api/events/entries"
	send := func(space string, ops ...op) {
		t.Helper()
		f.event = space
		f.atomic(a.syncEvent, "/api/online?event="+space, request{Ops: ops})
	}
	spent := func(label string) op {
		return op{ID: uuid(), Target: uuid(), Kind: "expense", Data: data{Label: label, Date: day, Amount: amount(8750), Method: "Bar", Fields: map[string]string{"issuer": "Synthetic smithy"}}}
	}
	bags, hoses := spent("Synthetic bags"), spent("Synthetic hoses")
	front, first := receiptOps(bags.Target, day, "the front")
	reverse, second := receiptOps(bags.Target, day, "the back")
	other, third := receiptOps(hoses.Target, day, "another booking's")
	send(ledger, append(append(append([]op{bags, hoses}, first...), second...), third...)...)

	// The receipts of a workspace's booking: what each is called and holds.
	receipts := func(space, booking string) string {
		return f.value(`SELECT coalesce(string_agg(concat(data->>'Filename',' ',data->'Fields'->>'sha256',' ',md5(data->>'File')),',' ORDER BY data->'Fields'->>'sha256'),'none')
			FROM entries WHERE event=$1 AND kind='attachment' AND data->>'Reference'=$2`, space, booking)
	}
	booking := func(space, label string) string {
		return f.value("SELECT coalesce(string_agg(id,','),'') FROM entries WHERE event=$1 AND kind='expense' AND data->>'Label'=$2", space, label)
	}
	along := func(space, booking string) (with []entryRemoval) {
		t.Helper()
		out, err := f.request(t.Context(), a.eventInventory, entries+"?event="+space, nil)
		if err != nil {
			t.Fatal(err)
		}
		for _, item := range out.([]eventEntryChoice) {
			if item.Kind == "attachment" {
				t.Fatalf("a receipt is listed apart from its booking: %+v", item)
			}
			if item.ID == booking {
				for _, r := range item.Receipts {
					with = append(with, entryRemoval{Target: r.Target, Revision: r.Revision, Request: uuid()})
				}
			}
		}
		return with
	}
	change := func(space, target, destination string, with ...entryRemoval) eventEntryChange {
		action := "remove"
		if destination != "" {
			action = "move"
		}
		return eventEntryChange{Event: space, Target: target, Request: uuid(), Action: action, Destination: destination, Reason: "Belongs elsewhere", Revision: 1, With: with}
	}

	f.event = ledger
	held, with := receipts(ledger, bags.Target), along(ledger, bags.Target)
	if len(with) != 2 || strings.Count(held, ",") != 1 {
		t.Fatalf("the booking's receipts are not listed with it: %v, %s", with, held)
	}
	// All of them or none, and no other booking's.
	const kept = "Other entries or original documents reference this entry."
	f.refused(409, kept, a.changeEventEntry, entries, change(ledger, bags.Target, fair))
	f.refused(409, kept, a.changeEventEntry, entries, change(ledger, bags.Target, fair, with[0]))
	f.refused(409, "Only a wallet's own entries or a booking's receipts", a.changeEventEntry, entries, change(ledger, bags.Target, fair, append(with[:2:2], entryRemoval{Target: other, Revision: 1, Request: uuid()})...))
	f.refused(409, "This entry has changed", a.changeEventEntry, entries, change(ledger, bags.Target, fair, with[0], entryRemoval{Target: with[1].Target, Revision: 2, Request: uuid()}))
	if got := receipts(ledger, bags.Target); got != held {
		t.Fatalf("a refused move touched the receipts: %s", got)
	}

	move := change(ledger, bags.Target, fair, with...)
	f.atomic(a.changeEventEntry, entries, move)
	moved := booking(fair, bags.Data.Label)
	if got := receipts(fair, moved); got != held {
		t.Fatalf("the receipts arrived differently: %s, want %s", got, held)
	}
	// Asked for once more, as after a lost answer, nothing arrives twice.
	if _, err := f.request(t.Context(), a.changeEventEntry, entries, move); err != nil {
		t.Fatal(err)
	}
	if got := f.value(`SELECT concat((SELECT count(*) FROM entries WHERE event=$1 AND data->>'Label'=$3),' ',(SELECT count(*) FROM entries WHERE event=$2 AND kind='expense'),' ',(SELECT count(*) FROM entries WHERE event=$2 AND kind='attachment'))`, ledger, fair, bags.Data.Label); got != "0 1 2" {
		t.Fatalf("after the move and its repetition: %s", got)
	}
	// It was moved, not deleted: nothing of it can be entered again, and no log holds the files.
	if got := f.value("SELECT count(*)::text FROM "+removedBookingRows, ledger, bookingKinds); got != "0" {
		t.Fatalf("the moved booking is among the deleted ones: %s", got)
	}
	if got := f.value("SELECT string_agg(DISTINCT outcome,',') FROM operations WHERE event=$1 AND target=ANY($2)", ledger, []string{bags.Target, front, reverse}); got != "Eintrag umgebucht,Übernommen" {
		t.Fatalf("the record of the move: %s", got)
	}

	// The device that holds a receipt's file sends it to the booking as it is now, which waits for it.
	ropes := spent("Synthetic ropes")
	coil, slip := receiptOps(ropes.Target, day, "the ropes' slip")
	send(ledger, ropes, slip[0])
	f.event = ledger
	f.refused(409, "still needs to be uploaded", a.changeEventEntry, entries, change(ledger, ropes.Target, fair, along(ledger, ropes.Target)...))
	if got := f.value("SELECT concat(event,' ',data->>'Reference') FROM entries WHERE id=$1", coil); got != ledger+" "+ropes.Target {
		t.Fatalf("a receipt without its file was moved: %s", got)
	}
	send(ledger, slip[1])
	whole := receipts(ledger, ropes.Target)
	f.atomic(a.changeEventEntry, entries, change(ledger, ropes.Target, fair, along(ledger, ropes.Target)...))
	if got := receipts(fair, booking(fair, ropes.Data.Label)); got != whole || strings.HasSuffix(got, " ") {
		t.Fatalf("the receipt moved after its file came: %s, want %s", got, whole)
	}
	f.atomic(a.changeEventEntry, entries, change(fair, booking(fair, ropes.Data.Label), "", along(fair, booking(fair, ropes.Data.Label))...))

	// On to another event. The one it leaves can be cleared and deleted, receipts of its bookings included.
	f.event = fair
	f.atomic(a.changeEventEntry, entries, change(fair, moved, dance, along(fair, moved)...))
	tent := spent("Synthetic tent")
	_, bill := receiptOps(tent.Target, day, "the tent's bill")
	send(fair, append([]op{tent}, bill...)...)
	blocker := func(space string) string {
		t.Helper()
		out, err := f.request(t.Context(), a.deleteEvent, "/api/events/delete", map[string]any{"Event": space, "Check": true})
		if err != nil {
			t.Fatal(err)
		}
		return out.(map[string]string)["blocker"]
	}
	if got := blocker(fair); got != "" {
		t.Fatalf("a booking's receipt keeps its event: %s", got)
	}
	f.atomic(a.changeEventEntry, entries, change(fair, tent.Target, "", along(fair, tent.Target)...))
	f.atomic(a.deleteEvent, "/api/events/delete", map[string]any{"Event": fair})
	arrived := booking(dance, bags.Data.Label)
	if got := receipts(dance, arrived); got != held {
		t.Fatalf("the receipts after the event they came through was deleted: %s, want %s", got, held)
	}
	var files []string
	for _, r := range along(dance, arrived) {
		code, body := f.evidence(dance, arrived, r.Target)
		if code != http.StatusOK {
			t.Fatalf("a moved receipt does not open: %d %s", code, body)
		}
		files = append(files, strings.TrimPrefix(body, "\xff\xd8\xff"))
	}
	slices.Sort(files)
	if got := strings.Join(files, ","); got != "the back,the front" {
		t.Fatalf("the moved receipts hold %q", got)
	}
	// A document that belongs to no booking has no way out of the event, and keeps it.
	stand := op{ID: uuid(), Target: uuid(), Kind: "bar", Data: data{Label: "Synthetic stand", Date: day}}
	_, plan := receiptOps(stand.Target, day, "a plan of the stand")
	send(dance, append([]op{stand}, plan...)...)
	if got := blocker(dance); !strings.HasPrefix(got, "Some entries of this event belong to a dedicated workflow") {
		t.Fatalf("a document of its own does not keep the event: %q", got)
	}
}

// evidence reads a receipt's file as the page opens it.
func (f *transactionFixture) evidence(space, booking, file string) (int, string) {
	f.t.Helper()
	r := httptest.NewRequestWithContext(f.t.Context(), "GET", "/api/booking-evidence?"+url.Values{"event": {space}, "booking": {booking}, "file": {file}, "revision": {"1"}}.Encode(), nil)
	r.AddCookie(&http.Cookie{Name: "bonfire_session", Value: f.cookie})
	w := httptest.NewRecorder()
	f.app.bookingEvidence(w, r)
	return w.Code, w.Body.String()
}
