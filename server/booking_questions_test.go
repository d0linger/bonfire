package main

import (
	"fmt"
	"os"
	"slices"
	"strings"
	"testing"
)

// An auditor reads the years they were given, with the reports and the history of a booking, and asks about single
// bookings; who keeps the books answers beside them, also in a closed year.
func TestAuditorsAskAboutBookings(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	const path, changes, day = "/api/events/questions", "/api/events/entries", "1981-03-02"
	open := func(name, year string) (string, string) {
		id := f.atomic(a.years, "/api/years", fiscalYear{Name: name, Starts: year + "-01-01", Ends: year + "-12-31"}).(fiscalYear).ID
		return id, f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", id)
	}
	given, ledger := open("Synthetic audited year", "1981")
	other, hidden := open("Synthetic hidden year", "1982")
	for _, f.event = range []string{ledger, hidden} {
		f.atomic(a.manage, "/api/manage", map[string]any{"Action": "accounts", "Accounts": false})
	}
	f.event = ledger

	accounts, roles, names := map[string]string{roleAdmin: f.cookie}, map[string]string{roleAdmin: roleAdmin}, map[string]string{}
	create := func(name, role string, spaces ...string) {
		t.Helper()
		login := strings.ToLower(name) + "-1981@example.invalid"
		if _, err := f.request(t.Context(), a.editAdminUser, "/api/admin/users/edit", changeAccount{Action: "create", Login: login, Label: "Synthetic " + name, Role: role, Until: map[bool]string{true: viennaToday()}[role == roleAudit],
			Password: secret(), CurrentPassword: os.Getenv("BONFIRE_ADMIN_PASSWORD"), Events: spaces, Reason: "Synthetic account"}); err != nil {
			t.Fatal(err)
		}
		accounts[name], roles[name], names[name] = secret(), role, login
		f.value("INSERT INTO sessions(token,username,expires) VALUES($1,$2,now()+interval '1 hour') RETURNING username", hash(accounts[name]), login)
	}
	create("Keeps", roleWrite)
	create("Reads", roleRead, ledger)
	create("Audits", roleAudit, ledger)
	create("Second", roleAudit, ledger)
	// Created after the auditor was given the year.
	fair := f.atomic(a.events, "/api/events", event{Name: "Synthetic audited fair", Year: given, Starts: "1981-06-01", Ends: "1981-06-02"}).(event).ID
	as := func(name string, act func()) {
		t.Helper()
		mine := f.cookie
		f.cookie, f.reads = accounts[name], !keepsBooks(roles[name])
		act()
		f.cookie, f.reads = mine, false
	}
	refused := func(name string, code int, why string, fn endpoint, path string, body any) {
		t.Helper()
		as(name, func() {
			_, err := f.request(t.Context(), fn, path, body)
			wantProblem(t, name, err, problem{code, why})
		})
	}

	// What each account opens: the auditor the whole year, whoever reads only what was ticked.
	spaces := func(name string) (seen []string) {
		t.Helper()
		as(name, func() {
			out, err := f.request(t.Context(), a.events, "/api/events", nil)
			if err != nil {
				t.Fatal(err)
			}
			for _, e := range out.([]listedEvent) {
				if e.ID == ledger || e.ID == fair || e.ID == hidden {
					seen = append(seen, map[string]string{ledger: "cashbook", fair: "fair", hidden: "hidden"}[e.ID])
				}
			}
			slices.Sort(seen)
		})
		return seen
	}
	for name, want := range map[string]string{"Keeps": "cashbook fair hidden", "Audits": "cashbook fair", "Reads": "cashbook"} {
		if got := strings.Join(spaces(name), " "); got != want {
			t.Fatalf("%s opens %q, want %q", name, got, want)
		}
	}
	as("Audits", func() {
		for year, want := range map[string]error{given: nil, other: problem{403, bookkeepOnly}} {
			_, err := f.request(t.Context(), a.yearBalances, "/api/year-balances?year="+year, nil)
			if want == nil && err != nil || want != nil && err != want {
				t.Fatalf("the balances of a year: %v, want %v", err, want)
			}
		}
	})
	refused("Reads", 403, bookkeepOnly, a.yearBalances, "/api/year-balances?year="+given, nil)

	enter := func(workspace, day, label string) string {
		t.Helper()
		id := uuid()
		f.mustBook(workspace, op{ID: uuid(), Target: id, Kind: "expense", Data: data{Label: label, Date: day, Amount: amount(3680), Method: "Bar"}})
		return id
	}
	soap, rope := enter(ledger, day, "Synthetic soap"), enter(ledger, day, "Synthetic rope")
	for _, name := range []string{"Audits", "Reads"} {
		as(name, func() {
			if _, err := f.request(t.Context(), a.syncEvent, "/api/online?event="+ledger, request{Ops: []op{{ID: uuid(), Target: uuid(), Kind: "expense", Data: data{Label: "Synthetic", Date: day, Amount: amount(1), Method: "Bar"}}}}); err == nil {
				t.Fatalf("%s booked", name)
			}
		})
	}

	// What the page of an account is told: the messages of a booking, and where one waits for it.
	told := func(name, booking string) (sent []string, waiting []string) {
		t.Helper()
		as(name, func() {
			out, err := f.request(t.Context(), a.syncEvent, "/api/online?event="+f.event, request{})
			if err != nil {
				t.Fatal(err)
			}
			all, there := out.(map[string]any)["questions"]
			if !there {
				sent = []string{"nothing"}
				return
			}
			for _, m := range all.(map[string][]bookingMessage)[booking] {
				sent = append(sent, fmt.Sprintf("%t %t %s: %s", m.Answer, m.Mine, strings.TrimPrefix(m.By, "Synthetic "), m.Text))
			}
			for _, b := range out.(map[string]any)["asked"].([]askedBooking) {
				waiting = append(waiting, b.Label)
			}
		})
		return sent, waiting
	}
	says := func(name, booking, messages, waiting string) {
		t.Helper()
		sent, waits := told(name, booking)
		for i, line := range sent {
			sent[i] = line
			for _, login := range names {
				sent[i] = strings.ReplaceAll(sent[i], " ("+login+")", "")
			}
		}
		if got := strings.Join(sent, "; "); got != messages {
			t.Fatalf("%s reads %q, want %q", name, got, messages)
		}
		if got := strings.Join(waits, ", "); got != waiting {
			t.Fatalf("a message waits for %s at %q, want %q", name, got, waiting)
		}
	}
	message := func(booking, text string) bookingMessageRequest {
		return bookingMessageRequest{Event: ledger, Booking: booking, ID: uuid(), Text: text}
	}
	send := func(name string, m bookingMessageRequest) bookingMessageRequest {
		t.Helper()
		as(name, func() {
			if _, err := f.request(t.Context(), a.askAboutBooking, path, m); err != nil {
				t.Fatal(err)
			}
		})
		return m
	}

	// Nobody answers what was not asked, and an account that only reads neither asks nor is told.
	refused("Keeps", 409, "This question was taken back meanwhile.", a.askAboutBooking, path, message(soap, "For the hall"))
	refused("Reads", 403, bookkeepOnly, a.askAboutBooking, path, message(soap, "For what?"))
	for why, wrong := range map[string]bookingMessageRequest{
		"Enter a text of up to 1000 characters.": message(soap, " \n "), "Invalid input.": {Event: ledger, Booking: soap, ID: "1", Text: "For what?"},
	} {
		refused("Audits", 422, why, a.askAboutBooking, path, wrong)
	}
	refused("Audits", 422, "Enter a text of up to 1000 characters.", a.askAboutBooking, path, message(soap, strings.Repeat("ä", 1001)))
	refused("Audits", 404, "This booking is no longer available.", a.askAboutBooking, path, message(uuid(), "For what?"))
	refused("Audits", 403, "You have no access to this workspace.", a.askAboutBooking, path, bookingMessageRequest{Event: hidden, Booking: soap, ID: uuid(), Text: "For what?"})

	// Either writes all of it or nothing, whatever fails on the way.
	asked := message(soap, "  For what was it?\nNothing is noted. ")
	as("Audits", func() { f.atomic(a.askAboutBooking, path, asked) })
	send("Audits", asked)
	says("Audits", soap, "false true Audits: For what was it?\nNothing is noted.", "")
	says("Second", soap, "false false Audits: For what was it?\nNothing is noted.", "")
	says("Keeps", soap, "false false Audits: For what was it?\nNothing is noted.", "Synthetic soap")
	says("Reads", soap, "nothing", "")
	changed := asked
	changed.Text = "Something else"
	refused("Audits", 422, "Invalid input.", a.askAboutBooking, path, changed)
	// From another workspace, whoever keeps the books is told too.
	f.event = hidden
	says("Keeps", soap, "", "Synthetic soap")
	f.event = ledger

	answered := send("Keeps", message(soap, "For cleaning the hall"))
	says("Keeps", soap, "false false Audits: For what was it?\nNothing is noted.; true true Keeps: For cleaning the hall", "")
	says("Audits", soap, "false true Audits: For what was it?\nNothing is noted.; true false Keeps: For cleaning the hall", "Synthetic soap")
	says("Second", soap, "false false Audits: For what was it?\nNothing is noted.; true false Keeps: For cleaning the hall", "")
	// Only the last message goes, and only by who sent it.
	gone := func(m bookingMessageRequest) bookingMessageRequest {
		m.Gone, m.Text = true, ""
		return m
	}
	refused("Audits", 409, "Somebody has written after it meanwhile.", a.askAboutBooking, path, gone(asked))
	refused(roleAdmin, 409, "Somebody has written after it meanwhile.", a.askAboutBooking, path, gone(answered))
	send("Keeps", gone(answered))
	send("Keeps", gone(answered))
	says("Keeps", soap, "false false Audits: For what was it?\nNothing is noted.", "Synthetic soap")
	send("Audits", gone(asked))
	says("Keeps", soap, "", "")
	refused("Keeps", 409, "This question was taken back meanwhile.", a.askAboutBooking, path, message(soap, "For cleaning the hall"))
	if got := f.value("SELECT string_agg(action,', ' ORDER BY id) FROM audit WHERE event=$1 AND entity_type IS NULL AND action~'(Rückfrage|Antwort)'", ledger); got != "Rückfrage gestellt, Rückfrage beantwortet, Antwort zurückgenommen, Rückfrage zurückgenommen" {
		t.Fatalf("the log says %q", got)
	}
	if n := f.value("SELECT count(*)::text FROM audit a WHERE strpos(a::text,'cleaning the hall')>0 OR strpos(a::text,'For what was it')>0"); n != "0" {
		t.Fatalf("%s lines of the log hold a message", n)
	}

	// The messages go along with a booking that is moved and are there again once a deleted one is.
	send("Audits", message(soap, "For what?"))
	send("Audits", message(rope, "How long?"))
	f.atomic(a.changeEventEntry, changes, eventEntryChange{Event: ledger, Target: rope, Request: uuid(), Action: "move", Destination: fair, Reason: "Belongs there", Revision: 1})
	moved := f.value("SELECT id FROM entries WHERE event=$1 AND kind='expense'", fair)
	removal := uuid()
	f.atomic(a.changeEventEntry, changes, eventEntryChange{Event: ledger, Target: soap, Request: removal, Action: "remove", Reason: "Entered twice", Revision: 1})
	says("Keeps", soap, "", "Synthetic rope")
	back := f.atomic(a.returnBooking, "/api/events/removed", map[string]string{"Event": ledger, "Removal": removal}).(map[string]string)["ID"]
	says("Keeps", back, "false false Audits: For what?", "Synthetic soap, Synthetic rope")
	f.event = fair
	says("Audits", moved, "false true Audits: How long?", "")
	f.event = ledger

	// The auditor reads who changed a booking when, but nothing of a workspace they may not open.
	steps := func(name, workspace, booking string) (did []string) {
		t.Helper()
		as(name, func() {
			out, err := f.request(t.Context(), a.bookingHistory, "/api/events/history?event="+workspace+"&booking="+booking, nil)
			if err != nil {
				t.Fatal(err)
			}
			for _, s := range out.([]bookingStep) {
				line := s.Did
				if s.From != nil {
					line += " from " + s.From.Name
				}
				did = append(did, line)
			}
		})
		return did
	}
	if got := strings.Join(steps("Audits", fair, moved), ", "); got != "entered, moved from "+f.value("SELECT name FROM events WHERE id=$1", ledger) {
		t.Fatalf("the history of a moved booking: %s", got)
	}
	refused("Reads", 403, "Write access is required.", a.bookingHistory, "/api/events/history?event="+ledger+"&booking="+back, nil)
	foreign := enter(hidden, "1982-05-20", "Synthetic lamp")
	f.event = hidden
	away := f.atomic(a.events, "/api/events", event{Name: "Synthetic hidden fair", Year: other, Starts: "1982-06-01", Ends: "1982-06-02"}).(event).ID
	f.atomic(a.changeEventEntry, changes, eventEntryChange{Event: hidden, Target: foreign, Request: uuid(), Action: "move", Destination: away, Reason: "Belongs there", Revision: 1})
	f.event = ledger
	came := f.value("SELECT id FROM entries WHERE event=$1 AND kind='expense'", away)
	f.value("INSERT INTO grants_event(username,event) SELECT name,$1 FROM users WHERE name=$2 RETURNING username", away, names["Audits"])
	if got := strings.Join(steps("Audits", away, came), ", "); got != "moved" {
		t.Fatalf("the history of a booking from elsewhere: %s", got)
	}
	if got := strings.Join(steps("Keeps", away, came), ", "); got != "entered, moved from "+f.value("SELECT name FROM events WHERE id=$1", hidden) {
		t.Fatalf("the history of a booking from elsewhere: %s", got)
	}

	// A closed workspace takes questions and answers.
	f.value("UPDATE events SET closed=true WHERE id=$1 RETURNING id::text", fair)
	last := bookingMessageRequest{Event: fair, Booking: moved, ID: uuid(), Text: "Twelve metres"}
	send("Keeps", last)
	f.event = fair
	says("Audits", moved, "false true Audits: How long?; true false Keeps: Twelve metres", "Synthetic rope")
	f.event = ledger

	// The role ends with its day, and everything given with it.
	f.value("UPDATE users SET access_until=(now() AT TIME ZONE 'Europe/Vienna')::date-1 WHERE name=$1 RETURNING name", names["Audits"])
	if err := a.expireAccess(t.Context()); err != nil {
		t.Fatal(err)
	}
	if got := f.value("SELECT active::text FROM users WHERE name=$1", names["Audits"]); got != "false" {
		t.Fatalf("the auditor's account is active after its day: %s", got)
	}
	refused("Audits", 401, "Sign in again.", a.askAboutBooking, path, message(back, "For what?"))
	// As an account that only reads, it opens the ticked workspaces alone.
	f.value("UPDATE users SET role='Read' WHERE name=$1 RETURNING name", names["Second"])
	if got := strings.Join(spaces("Second"), " "); got != "cashbook" {
		t.Fatalf("a former auditor opens %q", got)
	}
}
