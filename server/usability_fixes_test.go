package main

import (
	"fmt"
	"testing"
)

// A sponsorship paid in cash in the general cashbook: in total mode the cash
// total takes it; with accounts assigned it is received into one of them, such
// as the cash box, and a cash payment that names neither an account nor a
// wallet is refused.
func TestCashPaymentIntoCashbookAccount(t *testing.T) {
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
	day := "2321-03-10"
	y := call(a.years, "/api/years", fiscalYear{Name: "Cash payment year", Starts: "2321-03-01", Ends: "2321-03-31"}).(fiscalYear)
	ledger := f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", y.ID)
	post := func(ops ...op) error {
		_, err := f.request(t.Context(), a.syncEvent, "/api/online?event="+ledger, request{Ops: ops})
		return err
	}
	if err := post(op{ID: uuid(), Target: "claim", Kind: "sponsorship", Data: data{Label: "Synthetic banner", Date: day, Amount: amount(10000)}}); err != nil {
		t.Fatal(err)
	}
	if err := post(op{ID: uuid(), Target: "total", Kind: "payment", Data: data{Label: "Synthetic payment", Date: day, Amount: amount(1000), Method: "Bar", Reference: "claim"}}); err != nil {
		t.Fatal("a cash payment in a total-mode cashbook:", err)
	}
	y = call(a.years, "/api/years", fiscalYear{Name: "Cash account year", Starts: "2321-04-01", Ends: "2321-04-30"}).(fiscalYear)
	ledger = f.value("UPDATE event_records SET accounts=true WHERE fiscal_year=$1 AND general_ledger RETURNING id::text", y.ID)
	day = "2321-04-10"
	if err := post(
		op{ID: uuid(), Target: "box", Kind: "account", Data: data{Label: "Synthetic cash box", Date: day}},
		op{ID: uuid(), Target: "claim", Kind: "sponsorship", Data: data{Label: "Synthetic banner", Date: day, Amount: amount(10000)}},
	); err != nil {
		t.Fatal(err)
	}
	refused := post(op{ID: uuid(), Target: "loose", Kind: "payment", Data: data{Label: "Synthetic payment", Date: day, Amount: amount(4000), Method: "Bar", Reference: "claim"}})
	if refused == nil {
		t.Fatalf("a cash payment without account or wallet: %v", refused)
	}
	if err := post(op{ID: uuid(), Target: "paid", Kind: "payment", Data: data{Label: "Synthetic payment", Date: day, Amount: amount(4000), Method: "Bar", Reference: "claim", Account: "box"}}); err != nil {
		t.Fatal(err)
	}
	if got := f.value("SELECT data->>'Account' FROM entries WHERE event=$1 AND id='paid' AND kind='payment'", ledger); got != "box" {
		t.Fatalf("payment stored with account %q", got)
	}
}

// An original is dated on the chosen day, which is a calendar day, not in the
// future and not before the latest original of the workspace.
func TestOriginalDateGuard(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	v, err := f.request(t.Context(), a.years, "/api/years", fiscalYear{Name: "Original date year", Starts: "2322-01-01", Ends: "2322-12-31"})
	if err != nil {
		t.Fatal(err)
	}
	ledger := f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", v.(fiscalYear).ID)
	tx, err := f.owner.Begin(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(t.Context())
	d := device{Event: ledger}
	check := func(day string, want error) {
		t.Helper()
		if got := checkOriginalDate(t.Context(), tx, d, day, ""); fmt.Sprint(got) != fmt.Sprint(want) {
			t.Fatalf("%q: want %v, got %v", day, want, got)
		}
	}
	check("", fail("Enter the document date as a calendar day."))
	check("2026-02-30", fail("Enter the document date as a calendar day."))
	check("2999-01-01", fail("The document date cannot be in the future."))
	check("2026-03-01", nil)
	if _, err := tx.Exec(t.Context(), `INSERT INTO entries(event,id,revision,kind,data) VALUES($1,'original:x',1,'original','{"Date":"2026-05-04"}')`, ledger); err != nil {
		t.Fatal(err)
	}
	check("2026-05-03", fail("The document date cannot be earlier than the latest issued original."))
	check("2026-05-04", nil)
	// An original dated ahead does not hold back the next one.
	if _, err := tx.Exec(t.Context(), `INSERT INTO entries(event,id,revision,kind,data) VALUES($1,'original:y',1,'original','{"Date":"2999-02-02"}')`, ledger); err != nil {
		t.Fatal(err)
	}
	check("2026-05-04", nil)
	// Not before its booking, unless that booking lies ahead.
	if got := checkOriginalDate(t.Context(), tx, d, "2026-05-04", "2026-05-06"); fmt.Sprint(got) != fmt.Sprint(fail("The document date cannot be earlier than its booking.")) {
		t.Fatalf("before the booking: %v", got)
	}
	for _, booking := range []string{"2026-05-04", "2999-03-03", ""} {
		if got := checkOriginalDate(t.Context(), tx, d, "2026-05-04", booking); got != nil {
			t.Fatalf("booking %q: %v", booking, got)
		}
	}
	// Without a chosen day the booking's date is used within the same bounds.
	for booking, want := range map[string]string{"2026-06-01": "2026-06-01", "2026-01-10": "2026-05-04"} {
		if got, err := defaultOriginalDate(t.Context(), tx, d, booking); err != nil || got != want {
			t.Fatalf("default for %q: want %s, got %s %v", booking, want, got, err)
		}
	}
	for _, booking := range []string{"2999-01-01", ""} {
		if got, err := defaultOriginalDate(t.Context(), tx, d, booking); err != nil || got > "2999" || got < "2026-05-04" {
			t.Fatalf("default for %q: %s %v", booking, got, err)
		}
	}
}

// An event that only collects bookings of the general cashbook closes without
// counts; one with a wallet still needs its opening and observed balances.
// While it is open, the reason it takes no sheet result yet is sent along.
func TestEventWithoutCashCloses(t *testing.T) {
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
	const day = "2323-05-10"
	y := call(a.years, "/api/years", fiscalYear{Name: "Cashless event year", Starts: "2323-05-01", Ends: "2323-05-31"}).(fiscalYear)
	ledger := f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", y.ID)
	plain := call(a.events, "/api/events", event{Name: "Assigned only", Year: y.ID, Starts: day, Ends: day}).(event).ID
	kept := call(a.events, "/api/events", event{Name: "With wallet", Year: y.ID, Starts: day, Ends: day}).(event).ID
	call(a.syncEvent, "/api/online?event="+ledger, request{Ops: []op{{ID: uuid(), Target: "takings", Kind: "income",
		Data: data{Label: "Synthetic takings", Date: day, Amount: amount(5000), Method: "Bar"}}}})
	call(a.saveEventBookings, "/api/events/bookings", eventBookingChange{Request: uuid(), Ledger: ledger, Event: plain,
		Reason: "Synthetic assignment", Entries: []eventBookingTarget{{ID: "takings", SourceRevision: 1}}})
	call(a.syncEvent, "/api/online?event="+kept, request{Ops: []op{{ID: uuid(), Target: "w1", Kind: "wallet", Data: data{Label: "Synthetic wallet", Date: day}}}})

	view := call(a.syncEvent, "/api/online?event="+plain, request{}).(map[string]any)
	if view["sheetBlocker"] != "Only a closed event takes the result of a settlement sheet." {
		t.Fatalf("sheet blocker of an event with assignments: %v", view["sheetBlocker"])
	}
	for _, issue := range call(a.syncEvent, "/api/online?event="+plain, request{ClosingPreview: true}).([]closingIssue) {
		if issue.Area == "balances" {
			t.Fatalf("closing preview asks an event without cash for balances: %v", issue)
		}
	}
	call(a.syncEvent, "/api/online?event="+plain, request{Action: "Abschluss"})
	if f.value("SELECT closed::text FROM events WHERE id=$1", plain) != "true" {
		t.Fatal("the event without cash stayed open")
	}
	if _, err := f.request(t.Context(), a.syncEvent, "/api/online?event="+kept, request{Action: "Abschluss"}); fmt.Sprint(err) != "An opening balance and complete observed balances are required." {
		t.Fatalf("an event with a wallet closed without counts: %v", err)
	}
	// The way the event page names: an event settled on paper is closed
	// without counts, then the administrator records its sheet's result.
	paper := call(a.events, "/api/events", event{Name: "Settled on paper", Year: y.ID, Starts: day, Ends: day}).(event).ID
	call(a.syncEvent, "/api/online?event="+paper, request{Action: "Abschluss"})
	if blocker := call(a.syncEvent, "/api/online?event="+paper, request{}).(map[string]any)["sheetBlocker"]; blocker != "" {
		t.Fatalf("a closed event without entries cannot take its sheet's result: %v", blocker)
	}
	call(a.saveEventResult, "/api/events/result", eventResultChange{Request: uuid(), Event: paper, Receipts: amount(9000), Costs: amount(4000),
		Source: "Synthetic settlement sheet", Reason: "Settled on paper"})
	if blocker := call(a.syncEvent, "/api/online?event="+plain, request{}).(map[string]any)["sheetBlocker"]; blocker != "This event was settled in BONFIRE; its result comes from its bookings." {
		t.Fatalf("a closed event with assigned bookings: %v", blocker)
	}
}

// The check before removing everything of an event ignores its entries and
// assigned bookings, but names what removing them one by one would stop at,
// and any other reason it cannot be deleted; the inventory marks an approved
// price, which stays with its price version.
func TestEventDeleteCheck(t *testing.T) {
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
	const day = "2324-05-10"
	y := call(a.years, "/api/years", fiscalYear{Name: "Delete check year", Starts: "2324-05-01", Ends: "2324-05-31"}).(fiscalYear)
	ledger := f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", y.ID)
	fair := call(a.events, "/api/events", event{Name: "Mistaken fair", Year: y.ID, Starts: day, Ends: day}).(event).ID
	call(a.syncEvent, "/api/online?event="+ledger, request{Ops: []op{{ID: uuid(), Target: "takings", Kind: "income",
		Data: data{Label: "Synthetic takings", Date: day, Amount: amount(5000), Method: "Bar"}}}})
	call(a.saveEventBookings, "/api/events/bookings", eventBookingChange{Request: uuid(), Ledger: ledger, Event: fair,
		Reason: "Synthetic assignment", Entries: []eventBookingTarget{{ID: "takings", SourceRevision: 1}}})
	call(a.syncEvent, "/api/online?event="+fair, request{Ops: []op{
		{ID: uuid(), Target: "beer", Kind: "price", Data: data{Label: "Synthetic beer", Date: day, Amount: amount(400), Category: "Getränk", Unit: "0,5 l", Status: "Entwurf"}},
		{ID: uuid(), Target: "sale", Kind: "income", Data: data{Label: "Synthetic sale", Date: day, Amount: amount(800), Method: "Bar"}},
	}})
	check := func(want string) {
		t.Helper()
		if got := call(a.deleteEvent, "/api/events/delete", map[string]any{"Event": fair, "Check": true}); fmt.Sprint(got) != "map[blocker:"+want+"]" {
			t.Fatalf("want %q, got %v", want, got)
		}
	}
	check("")
	// An entry of a dedicated workflow or an approved price would stop the
	// removal halfway, so the check names it before anything is removed.
	f.value("INSERT INTO entries(event,id,revision,kind,data) VALUES($1,'settlement:w',1,'income','{}') RETURNING id", fair)
	check("Some entries of this event belong to a dedicated workflow, such as documents, imports or settlements. Handle them there first.")
	f.value("DELETE FROM entries WHERE event=$1 AND id='settlement:w' RETURNING id", fair)
	f.value(`UPDATE entries SET data=data||'{"Status":"Freigegeben"}' WHERE event=$1 AND id='beer' RETURNING id`, fair)
	check("An approved item price remains linked to its price version. Set it back to Draft with Edit on the Prices page first.")
	f.value(`UPDATE entries SET data=data||'{"Status":"Entwurf"}' WHERE event=$1 AND id='beer' RETURNING id`, fair)
	stored := f.value("SELECT count(*)::text FROM entries WHERE event=$1", fair)
	f.value(`INSERT INTO entries(event,id,revision,kind,data) VALUES($1,'till',1,'account','{"Label":"Synthetic till"}') RETURNING id`, fair)
	brigade := f.value("INSERT INTO fire_accounts(id,name,active) VALUES ($1,$2,true) RETURNING id::text", uuid(), "Synthetic brigade account "+uuid())
	f.value("INSERT INTO fire_account_links(event,local_id,account) VALUES ($1,'till',$2) RETURNING local_id", fair, brigade)
	check("This account is linked to a fire brigade account.")
	f.value("DELETE FROM fire_account_links WHERE event=$1 RETURNING local_id", fair)
	f.value("DELETE FROM entries WHERE event=$1 AND id='till' RETURNING id", fair)
	f.value(`INSERT INTO entries(event,id,revision,kind,data) VALUES($1,'march',1,'period','{"Label":"Synthetic period"}') RETURNING id`, fair)
	// A reopened period no longer closes the days, but its closing record stays.
	f.value(`INSERT INTO period_closures(id,period_id,version,starts,ends,reviewer,snapshot,reopened_by,reopened_reason,reopened_at)
		SELECT $1,'march',1,$2,$2,name,'{}',name,'Synthetic reopening',now() FROM users LIMIT 1 RETURNING id::text`, uuid(), day)
	check("A closing record already exists for this period.")
	if got := f.value("SELECT (count(*)-1)::text FROM entries WHERE event=$1", fair); got != stored {
		t.Fatalf("the check removed entries: %s of %s left", got, stored)
	}
	f.value("DELETE FROM period_closures WHERE period_id='march' RETURNING id::text")
	// An entry dated in a closed period outside the event's own days.
	f.value(`INSERT INTO entries(event,id,revision,kind,data) VALUES($1,'early',1,'expense','{"Label":"Synthetic early cost","Date":"2324-05-02"}') RETURNING id`, fair)
	closing := f.value(`INSERT INTO period_closures(id,period_id,version,starts,ends,reviewer,snapshot,fiscal_year)
		SELECT $1,'early-may',1,'2324-05-01','2324-05-03',name,'{}',$2 FROM users LIMIT 1 RETURNING id::text`, uuid(), y.ID)
	check("This entry belongs to a closed period.")
	f.value("DELETE FROM period_closures WHERE id=$1 RETURNING id::text", closing)
	f.value("DELETE FROM entries WHERE event=$1 AND id='early' RETURNING id", fair)
	f.value("DELETE FROM entries WHERE event=$1 AND id='march' RETURNING id", fair)
	f.value(`UPDATE entries SET data=data||'{"Status":"Freigegeben"}' WHERE event=$1 AND id='beer' RETURNING id`, fair)
	if f.value("SELECT (deleted_at IS NULL)::text FROM event_records WHERE id=$1", fair) != "true" {
		t.Fatal("the check deleted the event")
	}
	approved := map[string]bool{}
	for _, item := range call(a.eventInventory, "/api/events/entries?event="+fair, nil).([]eventEntryChoice) {
		approved[item.ID] = item.Approved
	}
	if !approved["beer"] || approved["sale"] {
		t.Fatalf("approved marks in the inventory: %v", approved)
	}
	f.value("INSERT INTO originals(event,subject,number,pdf,docx,snapshot) VALUES($1,'sale',990001,'','','{}') RETURNING number::text", fair)
	if got := call(a.deleteEvent, "/api/events/delete", map[string]any{"Event": fair, "Check": true}); fmt.Sprint(got) != "map[blocker:This event has issued original documents.]" {
		t.Fatalf("check of an event with an original: %v", got)
	}
}

// A fiscal year entered by mistake is deleted while it is empty, also when it
// took over accounts from the year before; one with a booking or an event is
// not. The deletion stays in the audit trail and the dates are free again.
func TestDeleteEmptyYear(t *testing.T) {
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
	refused := func(year, want string) {
		t.Helper()
		if _, err := f.request(t.Context(), a.deleteYear, "/api/years/delete", map[string]string{"Year": year}); fmt.Sprint(err) != want {
			t.Fatalf("want %q, got %v", want, err)
		}
	}
	mistake := call(a.years, "/api/years", fiscalYear{Name: "Mistaken year", Starts: "2325-01-01", Ends: "2325-12-31"}).(fiscalYear)
	ledger := f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", mistake.ID)
	call(a.syncEvent, "/api/online?event="+ledger, request{Ops: []op{{ID: uuid(), Target: "box", Kind: "account", Data: data{Label: "Synthetic box", Date: "2325-01-01"}}}})
	fair := call(a.events, "/api/events", event{Name: "Fair in the mistaken year", Year: mistake.ID, Starts: "2325-05-01", Ends: "2325-05-01"}).(event).ID
	refused(mistake.ID, "Delete the events of this fiscal year first.")
	call(a.deleteEvent, "/api/events/delete", map[string]string{"Event": fair})
	call(a.syncEvent, "/api/online?event="+ledger, request{Ops: []op{{ID: uuid(), Target: "sale", Kind: "income",
		Data: data{Label: "Synthetic sale", Date: "2325-02-01", Amount: amount(100), Method: "Bar"}}}})
	refused(mistake.ID, "This fiscal year has bookings. Only an empty fiscal year can be deleted.")
	call(a.changeEventEntry, "/api/events/entries", map[string]any{"Action": "remove", "Event": ledger, "Target": "sale", "Request": uuid(), "Revision": 1, "Reason": "Entered by mistake"})
	// A booking someone else entered is deleted with a reason too.
	call(a.syncEvent, "/api/online?event="+ledger, request{Ops: []op{{ID: uuid(), Target: "theirs", Kind: "income",
		Data: data{Label: "Synthetic sale", Date: "2325-02-02", Amount: amount(100), Method: "Bar"}}}})
	f.value("INSERT INTO users(name,password,role,otp_secret) VALUES('other-cashier','unused','Write','') RETURNING name")
	other := f.value(`INSERT INTO devices(id,username,event,name,secret,expires,online_actor)
		VALUES(gen_random_uuid(),'other-cashier',$1,'other-cashier',''::bytea,now(),true) RETURNING id::text`, ledger)
	f.value("UPDATE entries SET device=$2::uuid WHERE event=$1 AND id='theirs' RETURNING id", ledger, other)
	if _, err := f.request(t.Context(), a.changeEventEntry, "/api/events/entries", map[string]any{"Action": "remove", "Event": ledger, "Target": "theirs", "Request": uuid(), "Revision": 1, "Reason": "x"}); err == nil {
		t.Fatal("a booking was deleted without a reason")
	}
	call(a.changeEventEntry, "/api/events/entries", map[string]any{"Action": "remove", "Event": ledger, "Target": "theirs", "Request": uuid(), "Revision": 1, "Reason": "Entered twice"})
	call(a.deleteYear, "/api/years/delete", map[string]string{"Year": mistake.ID})
	if f.value("SELECT count(*)::text FROM fiscal_years WHERE id=$1", mistake.ID) != "0" ||
		f.value("SELECT (deleted_at IS NOT NULL AND fiscal_year IS NULL)::text FROM event_records WHERE id=$1", ledger) != "true" {
		t.Fatal("the empty year or its cashbook is still there")
	}
	if f.value("SELECT count(*)::text FROM audit WHERE action='Leeres Geschäftsjahr gelöscht' AND subject=$1", mistake.ID) != "1" {
		t.Fatal("the deletion is missing from the audit trail")
	}
	call(a.years, "/api/years", fiscalYear{Name: "Mistaken year", Starts: "2325-01-01", Ends: "2325-12-31"})
}

// A sign-in tells the page how long it has left and is renewed only on
// request, for the installation's duration and never beyond twelve hours from
// the sign-in.
func TestSessionRenewal(t *testing.T) {
	f := newTxFixture(t)
	state := func(body any) map[string]any {
		t.Helper()
		v, err := f.request(t.Context(), f.app.sessionState, "/api/session", body)
		if err != nil {
			t.Fatal(err)
		}
		return v.(map[string]any)
	}
	token := hash(f.cookie)
	f.value("UPDATE sessions SET started_at=now()-interval '1 hour',expires=now()+interval '90 seconds' WHERE token=$1 RETURNING username", token)
	if got := state(nil); got["seconds"].(int) > 90 || got["renewable"] != true {
		t.Fatalf("session state before renewal: %v", got)
	}
	if got := state(struct{}{})["seconds"].(int); got < 29*60 || got > 30*60 {
		t.Fatalf("renewed for %d seconds, want the 30 minutes of the policy", got)
	}
	// The audit log names who stayed signed in, not the system.
	if got := f.value("SELECT username FROM audit WHERE entity_type='sessions' ORDER BY id DESC LIMIT 1"); got != f.value("SELECT audit_actor_id('leitung')") && got != "leitung" {
		t.Fatalf("the renewal is recorded for %q", got)
	}
	f.value("UPDATE sessions SET started_at=now()-interval '11 hours 55 minutes',expires=now()+interval '60 seconds' WHERE token=$1 RETURNING username", token)
	if got := state(struct{}{}); got["seconds"].(int) > 5*60 || got["renewable"] != false {
		t.Fatalf("renewal past the twelve-hour cap: %v", got)
	}
	f.value("UPDATE sessions SET expires=now()-interval '1 second' WHERE token=$1 RETURNING username", token)
	if _, err := f.request(t.Context(), f.app.sessionState, "/api/session", struct{}{}); fmt.Sprint(err) != "Sign in again." {
		t.Fatalf("an ended session was renewed: %v", err)
	}
}

// A booking of one's own in the open cashbook is corrected without a typed
// reason under the same limit as its deletion; the history keeps both
// versions under a fixed note. Once another entry refers to it, a correction
// needs a reason again.
func TestOwnBookingCorrectionWithoutReason(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	y, err := f.request(t.Context(), a.years, "/api/years", fiscalYear{Name: "Own correction year", Starts: "2326-02-01", Ends: "2326-02-28"})
	if err != nil {
		t.Fatal(err)
	}
	ledger := f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", y.(fiscalYear).ID)
	post := func(ops ...op) error {
		_, err := f.request(t.Context(), a.syncEvent, "/api/online?event="+ledger, request{Ops: ops})
		return err
	}
	day := "2326-02-10"
	if err := post(op{ID: uuid(), Target: "own", Kind: "income", Data: data{Label: "Synthetic sale", Date: day, Amount: amount(1200)}}); err != nil {
		t.Fatal(err)
	}
	if err := post(op{ID: uuid(), Base: 1, Target: "own", Kind: "income", Data: data{Label: "Synthetic sale", Date: day, Amount: amount(1250)}}); err != nil {
		t.Fatal("a correction of an own open booking without a reason:", err)
	}
	if got := f.value("SELECT data->>'Note' || ' ' || (data->>'Amount') FROM entries WHERE event=$1 AND id='own'", ledger); got != ownCorrectionNote+" 1250" {
		t.Fatalf("corrected booking stored as %q", got)
	}
	if got := f.value("SELECT count(*)::text FROM journal_history WHERE event=$1 AND target='own'", ledger); got == "0" {
		t.Fatal("the earlier version was not kept")
	}
	if err := post(op{ID: uuid(), Target: "back", Kind: "refund", Data: data{Label: "Synthetic refund", Date: day, Amount: amount(100), Reference: "own"}}); err != nil {
		t.Fatal(err)
	}
	if err := post(op{ID: uuid(), Base: 2, Target: "own", Kind: "income", Data: data{Label: "Synthetic sale", Date: day, Amount: amount(1300)}}); err == nil {
		t.Fatal("a booking another entry refers to was corrected without a reason")
	}
	if err := post(op{ID: uuid(), Base: 2, Target: "own", Kind: "income", Data: data{Label: "Synthetic sale", Date: day, Amount: amount(1300), Note: "Synthetic reason"}}); err != nil {
		t.Fatal("a correction with a reason:", err)
	}
}
