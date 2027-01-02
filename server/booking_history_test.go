package main

import (
	"fmt"
	"net/url"
	"os"
	"strings"
	"testing"
)

// A booking says who entered it, what it was before each correction and why, also from before it was deleted and
// entered again, or moved to another workspace.
func TestBookingHistory(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	const day = "1983-05-02"
	year := f.atomic(a.years, "/api/years", fiscalYear{Name: "Synthetic history", Starts: "1983-01-01", Ends: "1983-12-31"}).(fiscalYear)
	ledger := f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", year.ID)
	f.event = ledger
	f.atomic(a.manage, "/api/manage", map[string]any{"Action": "accounts", "Accounts": false})
	first := f.value("SELECT " + accountLabel + " FROM users u WHERE u.name='leitung'")
	mine, accounts := f.cookie, map[string]string{"": f.cookie}
	for _, role := range []string{roleWrite, "Read"} {
		login := strings.ToLower(role) + "-1983@example.invalid"
		f.atomic(a.editAdminUser, "/api/admin/users/edit", changeAccount{Action: "create", Login: login, Label: "Synthetic " + role, Role: role, Password: secret(), CurrentPassword: os.Getenv("BONFIRE_ADMIN_PASSWORD"), Events: []string{ledger}, Reason: "Synthetic account"})
		accounts[role] = secret()
		f.value("INSERT INTO sessions(token,username,expires) VALUES($1,$2,now()+interval '1 hour') RETURNING username", hash(accounts[role]), login)
	}
	as := func(role string, act func()) {
		f.cookie = accounts[role]
		act()
		f.cookie = mine
	}
	address := func(workspace, booking string) string {
		return "/api/events/history?" + url.Values{"event": {workspace}, "booking": {booking}}.Encode()
	}
	steps := func(workspace, booking string) (told []string) {
		t.Helper()
		out, err := f.request(t.Context(), a.bookingHistory, address(workspace, booking), nil)
		if err != nil {
			t.Fatal(err)
		}
		last := ""
		for _, s := range out.([]bookingStep) {
			if at := s.At.UTC().Format("20060102150405.000000"); at < last || s.At.IsZero() {
				t.Fatalf("%s is out of order", s.Did)
			} else {
				last = at
			}
			did, by := s.Did, strings.Replace(s.By, first, "first", 1)
			if s.From != nil {
				did += fmt.Sprintf(" from %s %t", s.From.Name, s.From.General)
			}
			told = append(told, fmt.Sprintf("%s by %s: %s %d %q", did, by, s.Data.Label, *s.Data.Amount, s.Data.Note))
		}
		return told
	}
	told := func(got []string, want ...string) {
		t.Helper()
		if strings.Join(got, "\n") != strings.Join(want, "\n") {
			t.Fatalf("the history reads\n%s\nwant\n%s", strings.Join(got, "\n"), strings.Join(want, "\n"))
		}
	}

	fuel, paper := uuid(), uuid()
	expense := func(target string, base, cents int64, label, note string) op {
		return op{ID: uuid(), Target: target, Base: base, Kind: "expense", Data: data{Label: label, Date: day, Amount: amount(cents), Method: "Bar", Note: note}}
	}
	f.mustBook(ledger, expense(fuel, 0, 11980, "Synthetic fuel", "Synthetic remark"))
	told(steps(ledger, fuel), `entered by first: Synthetic fuel 11980 "Synthetic remark"`)
	as(roleWrite, func() { f.mustBook(ledger, expense(fuel, 1, 11890, "Synthetic fuel", "Digits swapped")) })
	writer := "Synthetic Write (write-1983@example.invalid)"
	entered, corrected := `entered by first: Synthetic fuel 11980 "Synthetic remark"`, `corrected by `+writer+`: Synthetic fuel 11890 "Digits swapped"`
	told(steps(ledger, fuel), entered, corrected)
	// What was refused as a conflict changed nothing, decided on or not.
	for i, outcome := range []string{"Konflikt", "Geklärt"} {
		if _, err := f.owner.Exec(t.Context(), `INSERT INTO operations(id,event,device,seq,digest,target,base,kind,data,outcome)
			SELECT gen_random_uuid(),event,device,-seq-$3,digest,target,base,kind,data||'{"Label":"Refused"}',$2 FROM operations WHERE target=$1 AND base=0`, fuel, outcome, i); err != nil {
			t.Fatal(err)
		}
	}
	told(steps(ledger, fuel), entered, corrected)
	f.value("UPDATE operations SET outcome='Geklärt' WHERE target=$1 AND outcome='Konflikt' RETURNING outcome", fuel)
	// What was taken over is a step of that decision: its time, whoever took it, and a correction wherever something
	// stood here by then. A kind without a journal of its own tells it too.
	take := func(target string, revision, cents int64) {
		t.Helper()
		id := f.value(`INSERT INTO operations(id,event,device,seq,digest,target,base,kind,data,outcome,recorded_at)
			SELECT gen_random_uuid(),event,device,1000000+seq,digest,target,base,kind,jsonb_set(data-'Note','{Amount}',to_jsonb($2::bigint)),'Konflikt',recorded_at-interval '1 day'
			FROM operations WHERE target=$1 AND base=0 AND outcome='Übernommen' RETURNING id::text`, target, cents)
		f.atomic(a.syncEvent, "/api/online?event="+ledger, request{Resolve: id, Choice: "übernehmen", Reason: "Synthetic decision", Last: revision})
	}
	as(roleWrite, func() { take(fuel, 2, 11700) })
	taken := `corrected by ` + writer + `: Synthetic fuel 11700 "Konflikt übernommen"`
	told(steps(ledger, fuel), entered, corrected, taken)

	// Deleted and entered again it is another booking, which still knows where it comes from.
	remove := map[string]any{"Action": "remove", "Event": ledger, "Target": fuel, "Revision": 3, "Request": uuid(), "Reason": "Synthetic double entry"}
	f.atomic(a.changeEventEntry, "/api/events/entries", remove)
	f.refused(404, "no longer available", a.bookingHistory, address(ledger, fuel), nil)
	fuel = f.atomic(a.returnBooking, "/api/events/removed", map[string]string{"Event": ledger, "Removal": remove["Request"].(string)}).(map[string]string)["ID"]
	back := []string{entered, corrected, taken, `deleted by first: Synthetic fuel 11700 "Konflikt übernommen"`, `returned by first: Synthetic fuel 11700 "Konflikt übernommen"`}
	told(steps(ledger, fuel), back...)

	// So does one that was moved: that is a single step, which names the workspace it came from.
	fair := f.atomic(a.events, "/api/events", event{Name: "Synthetic fair", Starts: day, Ends: day, Year: year.ID}).(event)
	f.atomic(a.changeEventEntry, "/api/events/entries", map[string]any{"Action": "move", "Event": ledger, "Target": fuel, "Destination": fair.ID, "Revision": 1, "Request": uuid(), "Reason": "Belongs to the fair"})
	moved := f.value("SELECT id FROM entries WHERE event=$1 AND kind='expense'", fair.ID)
	got := steps(fair.ID, moved)
	told(got[:len(got)-1], back...)
	if name := f.value("SELECT name FROM event_records WHERE id=$1", ledger); !strings.HasPrefix(got[5], "moved from "+name+" true by first: Synthetic fuel 11700") {
		t.Fatalf("moved here: %s", got[5])
	}

	// An invoice still to be paid is no movement of money, and has its history as well.
	bill := op{ID: uuid(), Target: paper, Kind: "bill", Data: data{Label: "Synthetic paper", Date: day, Amount: amount(500)}}
	f.mustBook(ledger, bill)
	bill.ID, bill.Base, bill.Data.Amount, bill.Data.Note = uuid(), 1, amount(700), "As invoiced"
	f.mustBook(ledger, bill)
	invoiced := []string{`entered by first: Synthetic paper 500 ""`, `corrected by first: Synthetic paper 700 "As invoiced"`}
	told(steps(ledger, paper), invoiced...)
	as(roleWrite, func() { take(paper, 2, 650) })
	told(steps(ledger, paper), append(invoiced, `corrected by `+writer+`: Synthetic paper 650 "Konflikt übernommen"`)...)

	// It is for those who keep the books, and about bookings.
	contact := uuid()
	f.mustBook(ledger, op{ID: uuid(), Target: contact, Kind: "contact", Data: data{Label: "Synthetic shop", Date: day}})
	f.refused(404, "no longer available", a.bookingHistory, address(ledger, contact), nil)
	f.refused(404, "no longer available", a.bookingHistory, address(fair.ID, paper), nil)
	as(roleWrite, func() { told(steps(fair.ID, moved), got...) })
	as("Read", func() { f.refused(403, "Write access", a.bookingHistory, address(ledger, paper), nil) })
}
