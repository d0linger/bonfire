package main

import (
	"fmt"
	"os"
	"strings"
	"testing"
)

// Money with a purpose is one list for the brigade: the cashbook of the year that runs shows it, whoever keeps the books
// changes it, and the next year goes on with it.
func TestEarmarkedFunds(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	const path, elsewhere = "/api/events/earmarked", "This list is kept in the open cashbook of the current fiscal year."
	day := func(days int) string { return f.value("SELECT ("+viennaDay+"+$1::int)::text", days) }
	open := func(name string, from, until int) (string, string) {
		id := f.atomic(a.years, "/api/years", fiscalYear{Name: name, Starts: day(from), Ends: day(until)}).(fiscalYear).ID
		return id, f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", id)
	}
	// What the page of a workspace is told, without the IDs; nothing at all where the list is not kept.
	told := func(what, workspace, want string) {
		t.Helper()
		out, err := f.request(t.Context(), a.syncEvent, "/api/online?event="+workspace, request{})
		if err != nil {
			t.Fatal(err)
		}
		got := "nothing"
		if funds, _ := out.(map[string]any)["earmarked"].([]earmarkedFund); funds != nil {
			got = ""
			for _, one := range funds {
				if one.Since != viennaToday() {
					t.Fatalf("%s: noted on %s", what, one.Since)
				}
				got += fmt.Sprintf("%s %d r%d; ", one.Purpose, one.Amount, one.Revision)
			}
		}
		if got != want {
			t.Fatalf("%s: %q, want %q", what, got, want)
		}
	}
	// A year that is over and has no successor yet is still the one that runs.
	year, ledger := open("Synthetic funds", -20, -11)
	fair := f.atomic(a.events, "/api/events", event{Name: "Synthetic funds fair", Year: year, Starts: day(-15), Ends: day(-15)}).(event).ID
	told("before", ledger, "")
	told("an event", fair, "nothing")
	spreader, youth := uuid(), uuid()
	fund := func(id, purpose string, amount, revision int64) fundRequest {
		return fundRequest{Event: ledger, ID: id, Purpose: purpose, Amount: amount, Revision: revision}
	}
	f.atomic(a.keepFund, path, fund(spreader, " Synthetic donation for the spreader ", 50000, 0))
	f.atomic(a.keepFund, path, fund(youth, "Synthetic camp", 30000, 0))
	told("noted", ledger, "Synthetic donation for the spreader 50000 r1; Synthetic camp 30000 r1; ")
	// Sent again after a lost answer, nothing more happens; another text under the same ID is refused.
	f.atomic(a.keepFund, path, fund(spreader, "Synthetic donation for the spreader", 50000, 0))
	f.atomic(a.keepFund, path, fund(spreader, "Synthetic donation for the spreader", 42000, 1))
	f.atomic(a.keepFund, path, fund(spreader, "Synthetic donation for the spreader", 42000, 1))
	const stale = "This was changed in the meantime. Look at it again."
	f.refused(409, stale, a.keepFund, path, fund(spreader, "Synthetic donation for the spreader", 41000, 1))
	f.refused(409, stale, a.keepFund, path, fund(spreader, "Synthetic donation for the spreader", 41000, 0))
	f.refused(409, stale, a.keepFund, path, fund(uuid(), "Synthetic stranger", 100, 1))
	away := fundRequest{Event: ledger, ID: youth, Gone: true, Revision: 2}
	f.refused(409, stale, a.keepFund, path, away)
	away.Revision = 1
	f.atomic(a.keepFund, path, away)
	f.atomic(a.keepFund, path, away)
	f.refused(409, stale, a.keepFund, path, fund(youth, "Synthetic camp", 20000, 1))
	// The request that noted it, sent once more by now, does not bring it back.
	f.refused(409, stale, a.keepFund, path, fund(youth, "Synthetic camp", 30000, 0))
	told("corrected", ledger, "Synthetic donation for the spreader 42000 r2; ")
	f.atomic(a.keepFund, path, fund(spreader, "Synthetic gift for the spreader", 42000, 2))
	told("another purpose", ledger, "Synthetic gift for the spreader 42000 r3; ")
	// The log names each step and the amounts, and leaves the purpose out.
	if logged := f.value(`SELECT string_agg(action,', ' ORDER BY id) FROM audit WHERE event=$1 AND action LIKE 'Zweck%'`, ledger); logged !=
		"Zweckgebundenes Geld eingetragen, Zweckgebundenes Geld eingetragen, Zweckgebundenes Geld geändert, Zweckgebundenes Geld nicht mehr gebunden, Zweckgebundenes Geld geändert" {
		t.Fatalf("the log says %q", logged)
	}
	if amounts := f.value(`SELECT (changes->'amount'->>'old_value')||' '||(changes->'amount'->>'new_value')||' '||count(*) OVER () FROM audit
			WHERE entity_type='earmarked_funds' AND action='UPDATE' AND changes ? 'amount'`); amounts != "50000 42000 1" {
		t.Fatalf("the log has the amounts %q", amounts)
	}
	if n := f.value("SELECT count(*) FROM audit WHERE concat_ws(' ',action,subject,changes) ~ 'spreader|camp'"); n != "0" {
		t.Fatalf("the log has a purpose %s times", n)
	}

	for _, purpose := range []string{"", "  ab ", "🚒🚒", strings.Repeat("ß", mostPurpose+1)} {
		f.refused(422, "Say what the money is for (3–120 characters).", a.keepFund, path, fund(uuid(), purpose, 100, 0))
	}
	for _, amount := range []int64{0, -1, maxPlanned + 1} {
		f.refused(422, "Enter an amount greater than zero.", a.keepFund, path, fund(uuid(), "Synthetic amount", amount, 0))
	}
	f.refused(422, "Invalid input.", a.keepFund, path, fund("spreader", "Synthetic name", 100, 0))
	other := fund(uuid(), "Synthetic fair money", 100, 0)
	other.Event = fair
	f.refused(409, elsewhere, a.keepFund, path, other)
	f.value("INSERT INTO earmarked_funds(id,purpose,amount) SELECT gen_random_uuid(),'Synthetic filler',1 FROM generate_series(2,$1::int) RETURNING ''", mostFunds)
	f.refused(409, "The list holds at most 100 amounts.", a.keepFund, path, fund(uuid(), "Synthetic too many", 100, 0))
	f.value("WITH gone AS (DELETE FROM earmarked_funds WHERE purpose='Synthetic filler' RETURNING 1) SELECT count(*) FROM gone")

	// Who only reads is not told of it, and changes nothing.
	mine := f.cookie
	for _, role := range []string{roleRead, roleAudit} {
		login := strings.ToLower(role) + "-funds@example.invalid"
		f.atomic(a.editAdminUser, "/api/admin/users/edit", changeAccount{Action: "create", Login: login, Label: "Synthetic " + role, Role: role, Until: map[bool]string{true: viennaToday()}[role == roleAudit],
			Password: secret(), CurrentPassword: os.Getenv("BONFIRE_ADMIN_PASSWORD"), Events: []string{ledger}, Reason: "Synthetic account"})
		cookie := secret()
		f.value("INSERT INTO sessions(token,username,expires) VALUES($1,$2,now()+interval '1 hour') RETURNING username", hash(cookie), login)
		f.cookie, f.reads = cookie, true
		told(role, ledger, "nothing")
		_, err := f.request(t.Context(), a.keepFund, path, fund(uuid(), "Synthetic reader", 100, 0))
		wantProblem(t, role, err, problem{403, bookkeepOnly})
		f.cookie, f.reads = mine, false
	}

	// The next year takes the list over on its first day, not before.
	_, later := open("Synthetic funds later", 11, 20)
	told("before the next year", ledger, "Synthetic gift for the spreader 42000 r3; ")
	told("a year to come", later, "nothing")
	// It ends before today, and leaves these days to TestOwnTasks.
	_, next := open("Synthetic funds next", -10, -5)
	told("the year before", ledger, "nothing")
	told("the next year", next, "Synthetic gift for the spreader 42000 r3; ")
	f.refused(409, elsewhere, a.keepFund, path, fund(spreader, "Synthetic gift for the spreader", 100, 3))
	// A closed one keeps it for the one that follows.
	f.value("UPDATE events SET closed=true WHERE id=$1 RETURNING id::text", next)
	told("closed", next, "nothing")
	ledger = next
	f.refused(409, elsewhere, a.keepFund, path, fund(spreader, "Synthetic gift for the spreader", 100, 3))
}
