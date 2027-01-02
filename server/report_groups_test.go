package main

import (
	"maps"
	"net/http"
	"net/http/httptest"
	"os"
	"regexp"
	"slices"
	"strings"
	"testing"
)

// The page offers the groups it has words for, and the server takes the same ones.
func TestReportGroupsAreThoseOfThePage(t *testing.T) {
	page, err := os.ReadFile("../web/report-groups.js")
	if err != nil {
		t.Fatal(err)
	}
	offered := map[string]bool{}
	for _, group := range regexp.MustCompile(`\{ id: "(\w+)", name: "`).FindAllSubmatch(page, -1) {
		offered[string(group[1])] = true
	}
	if want := slices.Sorted(maps.Keys(offered)); !slices.Equal(reportGroups, want) {
		t.Fatalf("the server takes %v, the page offers %v", reportGroups, want)
	}
}

// A group is kept beside its booking, of a closed year too, and changes nothing about it. It goes with the booking.
func TestReportGroups(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	const choose = "/api/report-groups"
	year := f.atomic(a.years, "/api/years", fiscalYear{Name: "Synthetic groups", Starts: "1992-01-01", Ends: "1992-12-31"}).(fiscalYear)
	f.event = f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", year.ID)
	f.atomic(a.manage, "/api/manage", map[string]any{"Action": "accounts", "Accounts": false})
	group := func(entry, group string) map[string]any {
		return map[string]any{"Event": f.event, "Entry": entry, "Group": group}
	}
	chosen := func(want map[string]string) {
		t.Helper()
		got, err := f.request(t.Context(), a.chosenGroups, choose+"?event="+f.event, nil)
		if err != nil || !maps.Equal(got.(map[string]string), want) {
			t.Fatalf("chosen: %v (%v), want %v", got, err, want)
		}
	}
	enter := func(kind, label string) string {
		t.Helper()
		id := uuid()
		f.mustBook(f.event, op{ID: uuid(), Target: id, Kind: kind, Data: data{Label: label, Date: "1992-03-04", Amount: amount(1250), Method: "Bar"}})
		return id
	}
	diesel, gift := enter("expense", "Synthetic diesel"), enter("income", "Synthetic gift")
	chosen(map[string]string{})

	before := f.value("SELECT md5(string_agg(e::text,',' ORDER BY id)) FROM entries e WHERE event=$1", f.event)
	f.atomic(a.chooseGroup, choose, group(diesel, "vehicles"))
	f.atomic(a.chooseGroup, choose, group(gift, "donations"))
	// A closed year gets its groups too.
	for _, closed := range []string{
		"UPDATE event_records SET closed=true WHERE id='" + f.event + "'", "UPDATE fiscal_years SET closed=true WHERE id='" + year.ID + "'",
	} {
		if _, err := f.owner.Exec(t.Context(), closed); err != nil {
			t.Fatal(err)
		}
	}
	f.atomic(a.chooseGroup, choose, group(diesel, "equipment"))
	logged := f.value("SELECT count(*)::text FROM audit WHERE event=$1 AND entity_type='report_groups'", f.event)
	f.atomic(a.chooseGroup, choose, group(diesel, "equipment")) // Once more, as after a lost answer.
	if again := f.value("SELECT count(*)::text FROM audit WHERE event=$1 AND entity_type='report_groups'", f.event); logged != "3" || again != logged {
		t.Fatalf("the log has %s lines, then %s", logged, again)
	}
	chosen(map[string]string{diesel: "equipment", gift: "donations"})
	if after := f.value("SELECT md5(string_agg(e::text,',' ORDER BY id)) FROM entries e WHERE event=$1", f.event); after != before {
		t.Fatal("choosing a group changed a booking")
	}
	if got := f.value(`SELECT string_agg(action||' '||coalesce(changes#>>'{report_group,old_value}','-')||' '||coalesce(changes#>>'{report_group,new_value}','-'),', ' ORDER BY id)
			FROM audit WHERE event=$1 AND entity_type='report_groups'`, f.event); got != "CREATE - vehicles, CREATE - donations, UPDATE vehicles equipment" {
		t.Fatalf("the log: %s", got)
	}

	f.atomic(a.chooseGroup, choose, group(gift, ""))
	chosen(map[string]string{diesel: "equipment"})
	f.refused(422, "Choose a group from the list.", a.chooseGroup, choose, group(diesel, "Vehicles"))
	f.refused(410, "This booking was deleted meanwhile.", a.chooseGroup, choose, group("gone", "vehicles"))
	f.refused(422, "Select a workspace.", a.chooseGroup, choose, map[string]any{"Entry": diesel, "Group": "vehicles"})

	// Who only reads sees the groups of a cashbook they have access to, and chooses none.
	cookie := secret()
	f.value("INSERT INTO users(name,password,role) VALUES('synthetic-groups-1992','unused','Read') RETURNING name")
	f.value("INSERT INTO sessions(token,username,expires) VALUES($1,'synthetic-groups-1992',now()+interval '1 hour') RETURNING username", hash(cookie))
	reading := func(fn endpoint, method, query, body string) (any, error) {
		r := httptest.NewRequestWithContext(t.Context(), method, choose+query, strings.NewReader(body))
		r.AddCookie(&http.Cookie{Name: "bonfire_session", Value: cookie})
		return fn(t.Context(), httptest.NewRecorder(), r)
	}
	if _, err := reading(a.chosenGroups, "GET", "?event="+f.event, ""); err != (problem{403, "You have no access to this workspace."}) {
		t.Fatalf("without access: %v", err)
	}
	f.value("INSERT INTO grants_event(event,username) VALUES($1,'synthetic-groups-1992') RETURNING username", f.event)
	if got, err := reading(a.chosenGroups, "GET", "?event="+f.event, ""); err != nil || !maps.Equal(got.(map[string]string), map[string]string{diesel: "equipment"}) {
		t.Fatalf("what a reading account sees: %v (%v)", got, err)
	}
	if _, err := reading(a.chooseGroup, "POST", "", `{"Event":"`+f.event+`","Entry":"`+diesel+`","Group":"fees"}`); err != (problem{403, bookkeepOnly}) {
		t.Fatalf("a reading account chose: %v", err)
	}

	for _, open := range []string{
		"UPDATE fiscal_years SET closed=false WHERE id='" + year.ID + "'", "UPDATE event_records SET closed=false WHERE id='" + f.event + "'",
	} {
		if _, err := f.owner.Exec(t.Context(), open); err != nil {
			t.Fatal(err)
		}
	}
	f.atomic(a.changeEventEntry, "/api/events/entries", map[string]any{"Action": "remove", "Event": f.event, "Target": diesel, "Request": uuid(), "Revision": 1, "Reason": "Entered twice"})
	chosen(map[string]string{})
}
