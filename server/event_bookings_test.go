package main

import (
	"fmt"
	"os"
	"strings"
	"testing"
)

// Assigning cashbook bookings to an event moves its result, never the
// cashbook: the bookings, the cashbook's balances and the year's account
// reconciliation stay exactly as they were.
func TestEventBookingAssignments(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	call := func(fn endpoint, path string, body any) any {
		t.Helper()
		v, err := f.request(t.Context(), fn, path, body)
		if err != nil {
			t.Fatal(path, err)
		}
		return v
	}
	refused := func(fn endpoint, path string, body any, want error) {
		t.Helper()
		if _, err := f.request(t.Context(), fn, path, body); fmt.Sprint(err) != fmt.Sprint(want) {
			t.Fatalf("%s: want %v, got %v", path, want, err)
		}
	}
	const day = "2319-05-10"
	y := call(a.years, "/api/years", fiscalYear{Name: "Assignment year", Starts: "2319-05-01", Ends: "2319-05-31"}).(fiscalYear)
	ledger := f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", y.ID)
	spring := call(a.events, "/api/events", event{Name: "Spring fair", Year: y.ID, Starts: day, Ends: day}).(event).ID
	summer := call(a.events, "/api/events", event{Name: "Summer fair", Year: y.ID, Starts: day, Ends: day}).(event).ID
	number := func(n int64) *int64 { return &n }
	booking := func(id, kind string, n int64) op {
		return op{ID: uuid(), Target: id, Kind: kind, Data: data{Label: "Synthetic " + id, Date: day, Amount: number(n), Method: "Bar"}}
	}
	post := func(event string, ops ...op) { call(a.syncEvent, "/api/online?event="+event, request{Ops: ops}) }
	post(ledger, booking("takings", "income", 50000), booking("supplies", "expense", 12000), booking("dues", "income", 3000),
		op{ID: uuid(), Target: "float", Kind: "deposit", Data: data{Label: "Synthetic deposit", Date: day, Amount: number(500), Method: "Bar"}})
	cashbook := func() string {
		t.Helper()
		tx, err := f.owner.Begin(t.Context())
		if err != nil {
			t.Fatal(err)
		}
		defer tx.Rollback(t.Context())
		balances, err := yearAccountBalances(t.Context(), tx, y.ID)
		if err != nil {
			t.Fatal(err)
		}
		return fmt.Sprint(balances) + f.value("SELECT md5(string_agg(id||':'||revision||':'||data::text,',' ORDER BY id)) FROM entries WHERE event=$1", ledger)
	}
	totals := func(event string) string {
		t.Helper()
		for _, e := range call(a.events, "/api/events?overview=1&year="+y.ID, nil).([]listedEvent) {
			if e.ID == event {
				return fmt.Sprint(*e.ReceiptsCents, " ", *e.PaidCents)
			}
		}
		t.Fatal("event missing from the overview")
		return ""
	}

	// The list offers income and expenses, not the deposit.
	const path = "/api/events/bookings"
	listed := call(a.eventBookings, path+"?event="+spring, nil).(map[string]any)
	if got := len(listed["bookings"].([]eventBooking)); got != 3 || listed["ledger"] != ledger {
		t.Fatalf("assignable bookings: %d in %v", got, listed["ledger"])
	}
	// A bare number finds that journal number or reference, not every text
	// with it. The three bookings, the dues and the deposit come first, all on
	// one day, so the first of these is number 5.
	numbered := booking("sheet:12", "expense", 100)
	numbered.Data.Label = "Synthetic 5 and 15"
	referenced := booking("sheet:7", "expense", 100)
	referenced.Data.Reference = "5"
	post(ledger, numbered, referenced, booking("sheet:112", "expense", 100))
	found := []string{}
	for _, b := range call(a.eventBookings, path+"?event="+spring+"&search=5", nil).(map[string]any)["bookings"].([]eventBooking) {
		found = append(found, fmt.Sprint(b.ID, "=", b.Number))
	}
	if fmt.Sprint(found) != "[sheet:12=5 sheet:7=6]" {
		t.Fatalf("bookings found by the number 5: %v", found)
	}
	before := cashbook()
	assign := eventBookingChange{Request: uuid(), Ledger: ledger, Event: spring, Reason: "Belongs to the spring fair",
		Entries: []eventBookingTarget{{ID: "takings", SourceRevision: 1}, {ID: "supplies", SourceRevision: 1}}}
	if got := f.atomic(a.saveEventBookings, path, assign).(map[string]any)["changed"]; got != 2 {
		t.Fatalf("assigned %v bookings", got)
	}
	// The identical request again changes nothing.
	if got := call(a.saveEventBookings, path, assign).(map[string]any)["changed"]; got != 0 {
		t.Fatalf("a retried request assigned %v bookings again", got)
	}
	if got := totals(spring); got != "50000 12000" {
		t.Fatalf("spring fair totals with its assigned bookings: %s", got)
	}
	// They are in the cashbook already, so the event holds nothing beside it.
	for _, e := range call(a.events, "/api/events?overview=1&year="+y.ID, nil).([]listedEvent) {
		if e.ID == spring && (e.WaitingCents == nil || *e.WaitingCents != 0) {
			t.Fatalf("spring fair holds %v beside its assigned bookings", e.WaitingCents)
		}
	}
	if got := totals(summer); got != "0 0" {
		t.Fatalf("summer fair totals: %s", got)
	}
	if open := call(a.eventBookings, path+"?event="+spring+"&unassigned=1", nil).(map[string]any)["bookings"].([]eventBooking); len(open) != 4 || open[0].Event != "" {
		t.Fatalf("bookings without an event: %+v", open)
	}
	if cashbook() != before {
		t.Fatal("an assignment changed the cashbook or the year's account balances")
	}
	// Each side's view learns of the assignment.
	view := call(a.syncEvent, "/api/online?event="+spring, request{}).(map[string]any)
	// Supplies, number 2, comes before takings, number 1, on the same day by name.
	if got := view["assigned"].([]eventBooking); len(got) != 2 || got[0].Label == "" || got[0].Number != 2 || got[1].Number != 1 || view["assignmentLedger"] != ledger {
		t.Fatalf("assigned bookings in the event's view: %+v from %v", got, view["assignmentLedger"])
	}
	marks := call(a.syncEvent, "/api/online?event="+ledger, request{}).(map[string]any)["assignments"].(map[string]map[string]string)
	if len(marks) != 2 || marks["takings"]["Name"] != "Spring fair" {
		t.Fatalf("assignments in the cashbook's view: %v", marks)
	}

	// A change needs the revision it was based on.
	// A reason counts characters: 500 umlauts fit, 501 do not.
	move := eventBookingChange{Request: uuid(), Ledger: ledger, Event: summer, Reason: strings.Repeat("ü", 500),
		Entries: []eventBookingTarget{{ID: "supplies", SourceRevision: 1}}}
	tooLong := move
	tooLong.Reason = strings.Repeat("ü", 501)
	refused(a.saveEventBookings, path, tooLong, fail("Select bookings and give a reason (3–500 characters)."))
	refused(a.saveEventBookings, path, move, problem{409, "An assignment changed in the meantime. Refresh the list."})
	move.Entries[0].Revision, move.Request = 1, uuid()
	call(a.saveEventBookings, path, move)
	if got := totals(spring) + " / " + totals(summer); got != "50000 0 / 0 12000" {
		t.Fatalf("totals after moving the supplies: %s", got)
	}
	// Only income and expenses can be assigned, and only from this year's cashbook.
	transfer := eventBookingChange{Request: uuid(), Ledger: ledger, Event: spring, Reason: "Not a result",
		Entries: []eventBookingTarget{{ID: "float", SourceRevision: 1}}}
	refused(a.saveEventBookings, path, transfer, fail("Only income and expenses of the cashbook can be assigned to an event."))
	transfer.Ledger = spring
	refused(a.saveEventBookings, path, transfer, fail("Assign bookings of the general cashbook."))

	// A receipt counts once: an assigned receipt is not allocated to a wallet,
	// and an allocated one is not assigned.
	count := func(w, phase string, n int64) op {
		return op{ID: uuid(), Target: countKey("count", w, phase), Kind: "count", Data: data{Label: phase, Date: day, Amount: number(n), Wallet: w, Phase: phase, Fields: map[string]string{"countMode": "amount", "countScope": "wallet"}}}
	}
	post(summer, op{ID: uuid(), Target: "till", Kind: "wallet", Data: data{Label: "till", Date: day}}, count("till", "Anfang", 1000), count("till", "Ende", 4000))
	link := walletReceiptChange{Event: summer, Wallet: "till", Receipt: "takings", Request: uuid(), Amount: 3000, Counted: 3000, SourceRevision: 1}
	refused(a.saveWalletLink, "/api/events/wallet-links", link, problem{409, "This receipt is assigned to an event. Remove that assignment first."})
	link.Receipt, link.Request = "dues", uuid()
	call(a.saveWalletLink, "/api/events/wallet-links", link)
	dues := eventBookingChange{Request: uuid(), Ledger: ledger, Event: spring, Reason: "Dues are no fair income",
		Entries: []eventBookingTarget{{ID: "dues", SourceRevision: 1}}}
	refused(a.saveEventBookings, path, dues, problem{409, "A selected receipt is already allocated to event wallets. Remove that allocation first."})

	// An event with assigned bookings is not deleted.
	refused(a.deleteEvent, "/api/events/delete", map[string]string{"Event": spring}, problem{409, "Remove the cashbook bookings assigned to this event first."})

	// Once the year is closed, an administrator still adds an event, closed
	// from the start, and assigns bookings to it; nobody else does.
	f.value("UPDATE fiscal_years SET closed=true WHERE id=$1 RETURNING id::text", y.ID)
	f.value("WITH c AS (UPDATE events SET closed=true WHERE fiscal_year=$1 RETURNING id) SELECT count(*)::text FROM c", y.ID)
	late := call(a.events, "/api/events", event{Name: "Late fair", Year: y.ID, Starts: day, Ends: day}).(event)
	if !late.Closed || f.value("SELECT closed::text FROM events WHERE id=$1", late.ID) != "true" {
		t.Fatal("an event added to a closed fiscal year is open")
	}
	end := eventBookingChange{Request: uuid(), Ledger: ledger, Event: late.ID, Reason: "Found on the late fair's sheet",
		Entries: []eventBookingTarget{{ID: "takings", SourceRevision: 1, Revision: 1}}}
	writer := "writer-" + uuid()[:8]
	call(a.editAdminUser, "/api/admin/users", changeAccount{Action: "create", Login: writer, Role: roleWrite, Password: secret(),
		CurrentPassword: os.Getenv("BONFIRE_ADMIN_PASSWORD"), Reason: "Synthetic bookkeeper"})
	f.value("UPDATE users SET password_change_required=false WHERE name=$1 RETURNING name", writer)
	admin, session := f.cookie, secret()
	f.value("INSERT INTO sessions(token,username,expires) VALUES($1,$2,now()+interval '1 hour') RETURNING username", hash(session), writer)
	f.cookie = session
	refused(a.saveEventBookings, path, end, problem{403, "Only an administrator can change assignments in a closed fiscal year."})
	f.cookie = admin
	call(a.saveEventBookings, path, end)
	// The change in the closed year is marked as such in the audit trail.
	if got := f.value("SELECT count(*)::text FROM audit WHERE event=$1 AND action LIKE 'Veranstaltung zugeordnet im abgeschlossenen Geschäftsjahr · %'", late.ID); got != "1" {
		t.Fatalf("audit rows marking the closed year: %s", got)
	}
	accepted := end
	accepted.Entries = append([]eventBookingTarget(nil), end.Entries...)
	if got := totals(late.ID) + " / " + totals(spring); got != "50000 0 / 0 0" {
		t.Fatalf("totals after assigning in the closed year: %s", got)
	}
	// The event list marks an event with assigned bookings, so its page offers
	// no deletion the server would refuse.
	assignedMark := func(id string) bool {
		for _, e := range call(a.events, "/api/events?overview=1&year="+y.ID, nil).([]listedEvent) {
			if e.ID == id {
				return e.Assigned
			}
		}
		t.Fatalf("event %s is not listed", id)
		return false
	}
	if !assignedMark(late.ID) {
		t.Fatal("the event list does not mark an event with assigned bookings")
	}
	// Ending an assignment leaves the booking in the cashbook alone.
	end.Event, end.Request, end.Entries[0].Revision = "", uuid(), 2
	call(a.saveEventBookings, path, end)
	if got := totals(late.ID); got != "0 0" {
		t.Fatalf("totals after ending the assignment: %s", got)
	}
	if assignedMark(late.ID) {
		t.Fatal("the event list still marks an event whose assignments ended")
	}
	if cashbook() != before {
		t.Fatal("assignments changed the cashbook or the year's account balances")
	}

	// The result of a settlement sheet stands for a closed event settled
	// outside BONFIRE, without bookings of its own and without assigned ones.
	// Only an administrator records it; it is then the event's one result.
	const sheetPath = "/api/events/result"
	sheet := eventResultChange{Request: uuid(), Event: late.ID, Receipts: number(70000), Costs: number(25000),
		Source: "Synthetic settlement sheet", Reason: strings.Repeat("ü", 500)}
	f.cookie = session
	refused(a.saveEventResult, sheetPath, sheet, problem{403, "Only an administrator records the result of a settlement sheet."})
	f.cookie = admin
	for _, wrong := range []eventResultChange{
		{Request: uuid(), Event: late.ID, Receipts: number(1), Source: "Synthetic", Reason: "Only one amount"},
		{Request: uuid(), Event: late.ID, Receipts: number(-1), Costs: number(0), Source: "Synthetic", Reason: "A negative amount"},
		{Request: uuid(), Event: late.ID, Receipts: number(1), Costs: number(maxDocumentedCents + 1), Source: "Synthetic", Reason: "Too much"},
		{Request: uuid(), Event: late.ID, Receipts: number(1), Costs: number(0), Reason: "No source"},
		{Request: uuid(), Event: late.ID, Receipts: number(1), Costs: number(0), Source: strings.Repeat("ö", 201), Reason: "A long source"},
	} {
		refused(a.saveEventResult, sheetPath, wrong, fail("Enter the income, the expenses and the settlement sheet they come from (up to 200 characters)."))
	}
	tooLongSheet := sheet
	tooLongSheet.Reason = strings.Repeat("ü", 501)
	refused(a.saveEventResult, sheetPath, tooLongSheet, fail("Give a reason (3–500 characters)."))
	other := func(event string) eventResultChange {
		return eventResultChange{Request: uuid(), Event: event, Receipts: number(1), Costs: number(0), Source: "Synthetic", Reason: "Not this one"}
	}
	refused(a.saveEventResult, sheetPath, other(ledger), problem{409, "A cashbook has no result from a settlement sheet."})
	refused(a.saveEventResult, sheetPath, other(summer), problem{409, "This event has entries of its own; its result comes from them."})
	if got := f.atomic(a.saveEventResult, sheetPath, sheet).(map[string]any)["changed"]; got != 1 {
		t.Fatalf("recorded %v results", got)
	}
	// The identical request again changes nothing; the same request with other details is refused.
	if got := call(a.saveEventResult, sheetPath, sheet).(map[string]any)["changed"]; got != 0 {
		t.Fatalf("a retried request recorded %v results again", got)
	}
	reused := sheet
	reused.Source = "Another sheet"
	refused(a.saveEventResult, sheetPath, reused, problem{409, "This request already has different details."})
	if got := totals(late.ID); got != "70000 25000" {
		t.Fatalf("totals with the settlement sheet's result: %s", got)
	}
	for _, e := range call(a.events, "/api/events?overview=1&year="+y.ID, nil).([]listedEvent) {
		if (e.ID == late.ID) != e.SheetResult {
			t.Fatalf("settlement sheet mark of %s: %v", e.Name, e.SheetResult)
		}
	}
	lateView := call(a.syncEvent, "/api/online?event="+late.ID, request{}).(map[string]any)
	if got := fmt.Sprint(lateView["documented"], " ", lateView["documentedRevision"], " ", lateView["sheetAllowed"]); got != "{70000 25000 Synthetic settlement sheet} 1 true" {
		t.Fatalf("the event's view of its settlement sheet: %s", got)
	}
	// It has one result: no booking is assigned to it, it is neither deleted
	// nor reopened, and a change needs the revision it was based on.
	end.Event, end.Request = late.ID, uuid()
	refused(a.saveEventBookings, path, end, problem{409, "This event has the result of its settlement sheet. Remove it before assigning bookings."})
	// An assignment accepted before the result stays a retry without changes.
	if got := call(a.saveEventBookings, path, accepted).(map[string]any)["changed"]; got != 0 {
		t.Fatalf("a retried earlier assignment changed %v bookings", got)
	}
	refused(a.deleteEvent, "/api/events/delete", map[string]string{"Event": late.ID}, problem{409, "Remove the result of its settlement sheet first."})
	f.value("UPDATE fiscal_years SET closed=false WHERE id=$1 RETURNING id::text", y.ID)
	workspace := f.event
	f.event = late.ID
	refused(a.manage, "/api/manage", map[string]string{"Action": "reopen", "Reason": "Synthetic reopening"},
		problem{409, "Remove the result of its settlement sheet before reopening this event."})
	f.event = workspace
	f.value("UPDATE fiscal_years SET closed=true WHERE id=$1 RETURNING id::text", y.ID)
	changed := sheet
	changed.Request, changed.Receipts = uuid(), number(71000)
	refused(a.saveEventResult, sheetPath, changed, problem{409, "The result from the settlement sheet changed in the meantime. Refresh the page."})
	changed.Revision = 1
	call(a.saveEventResult, sheetPath, changed)
	if got := totals(late.ID); got != "71000 25000" {
		t.Fatalf("totals after correcting the settlement sheet's result: %s", got)
	}
	remove := eventResultChange{Request: uuid(), Event: late.ID, Revision: 2, Reason: "Synthetic removal reason"}
	call(a.saveEventResult, sheetPath, remove)
	if got := totals(late.ID); got != "0 0" {
		t.Fatalf("totals after removing the settlement sheet's result: %s", got)
	}
	remove.Request, remove.Revision = uuid(), 3
	refused(a.saveEventResult, sheetPath, remove, fail("This event has no result from a settlement sheet."))
	if view := call(a.syncEvent, "/api/online?event="+late.ID, request{}).(map[string]any); view["documented"] != nil || view["documentedRevision"] != int64(3) {
		t.Fatalf("the event's view after removing its settlement sheet: %v %v", view["documented"], view["documentedRevision"])
	}
	// The reason goes only into the protected store.
	if got := f.value("SELECT count(*)::text FROM decision_evidence WHERE explanation='Synthetic removal reason'") + " " +
		f.value("SELECT count(*)::text FROM audit WHERE action LIKE '%Synthetic removal%' OR changes::text LIKE '%Synthetic removal%'"); got != "1 0" {
		t.Fatalf("protected and audited copies of the reason: %s", got)
	}
	if cashbook() != before {
		t.Fatal("the settlement sheet's result changed the cashbook or the year's account balances")
	}
	// The added event has no closing record and nothing assigned, so an
	// administrator removes it, even with a closed period on its day.
	f.value(`INSERT INTO period_closures(id,period_id,version,starts,ends,reviewer,snapshot,fiscal_year)
		VALUES($1,'assignment-cutoff',1,$2,$2,'leitung','[]',$3) RETURNING id::text`, uuid(), day, y.ID)
	f.cookie = session
	refused(a.events, "/api/events", event{Name: "Writer's fair", Year: y.ID, Starts: day, Ends: day},
		problem{403, "Only an administrator can add an event to a closed fiscal year."})
	refused(a.deleteEvent, "/api/events/delete", map[string]string{"Event": late.ID},
		problem{403, "Only an administrator can delete a closed event without a closing record."})
	f.cookie = admin
	call(a.deleteEvent, "/api/events/delete", map[string]string{"Event": late.ID})
	for _, action := range []string{"Veranstaltung zugeordnet", "Veranstaltungszuordnung aufgehoben", "Veranstaltung im abgeschlossenen Geschäftsjahr nachgetragen",
		"Ergebnis laut Abrechnung erfasst", "Ergebnis laut Abrechnung entfernt"} {
		if f.value("SELECT count(*)::text FROM audit WHERE starts_with(action,$1)", action) == "0" {
			t.Fatalf("no audit row %q", action)
		}
	}
}
