package main

import (
	"fmt"
	"os"
	"strings"
	"testing"
)

// What is to be done by a day is one list for the installation, shown with the cashbook of the year that runs. A task that
// is ticked off can be taken up again, and a yearly one comes back the year after.
func TestOwnTasks(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	const path, stale = "/api/events/tasks", "This was changed in the meantime. Look at it again."
	day := func(days int) string { return f.value("SELECT ("+viennaDay+"+$1::int)::text", days) }
	// yearly is a day that every year has: the one after, where it is a 29 February.
	yearly := func(days int) string {
		if due := day(days); !strings.HasSuffix(due, "-02-29") {
			return due
		}
		return day(days + 1)
	}
	year := f.atomic(a.years, "/api/years", fiscalYear{Name: "Synthetic tasks", Starts: day(-4), Ends: day(10)}).(fiscalYear).ID
	ledger := f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", year)
	fair := f.atomic(a.events, "/api/events", event{Name: "Synthetic tasks fair", Year: year, Starts: day(-1), Ends: day(1)}).(event).ID
	listed := func(tasks []ownTask) (said string) {
		for _, one := range tasks {
			said += fmt.Sprintf("%s %s%s%s r%d; ", one.Task, one.Due, map[bool]string{true: " yearly"}[one.Yearly], map[bool]string{true: " done " + one.Done}[one.Done != ""], one.Revision)
		}
		return said
	}
	told := func(what, workspace, want string) {
		t.Helper()
		out, err := f.request(t.Context(), a.syncEvent, "/api/online?event="+workspace, request{})
		if err != nil {
			t.Fatal(err)
		}
		got := "nothing"
		if list, shown := out.(map[string]any)["tasks"].(taskList); shown {
			got = listed(list.Tasks)
			// Of two lists the page shows the one after more changes.
			if steps := f.value("SELECT count(*) FROM audit WHERE action LIKE 'Aufgabe %'"); fmt.Sprint(list.Changes) != steps {
				t.Fatalf("%s: read after %d changes, the log has %s", what, list.Changes, steps)
			}
		}
		if got != want {
			t.Fatalf("%s:\n%q, want\n%q", what, got, want)
		}
	}
	told("before", ledger, "")
	told("an event", fair, "nothing")
	grant, audit, old := uuid(), uuid(), uuid()
	task := func(id, text, due string, yearly bool, revision int64) taskRequest {
		return taskRequest{Event: ledger, ID: id, Task: text, Due: due, Yearly: yearly, Revision: revision}
	}
	step := func(id, step string, revision int64) taskRequest {
		return taskRequest{Event: ledger, ID: id, Step: step, Revision: revision}
	}
	answered := func(q taskRequest) taskList { return f.atomic(a.keepTask, path, q).(map[string]taskList)["tasks"] }
	first := answered(task(audit, "Synthetic audit", yearly(9), true, 0)).Changes
	noted := "Synthetic grant " + day(5) + " r1; Synthetic audit " + yearly(9) + " yearly r1; "
	// Sent again after a lost answer, nothing more happens; what is not the same is refused.
	for range 2 {
		if answer := answered(task(grant, "  Synthetic grant ", day(5), false, 0)); listed(answer.Tasks) != noted || answer.Changes != first+1 {
			t.Fatalf("answered %q after %d changes, want %q after %d", listed(answer.Tasks), answer.Changes, noted, first+1)
		}
	}
	told("noted", ledger, noted)
	f.atomic(a.keepTask, path, task(grant, "Synthetic grant", day(6), false, 1))
	f.atomic(a.keepTask, path, task(grant, "Synthetic grant", day(6), false, 1))
	f.refused(409, stale, a.keepTask, path, task(grant, "Synthetic grant", day(7), false, 1))
	f.refused(409, stale, a.keepTask, path, task(grant, "Synthetic grant", day(7), false, 0))
	f.refused(409, stale, a.keepTask, path, task(uuid(), "Synthetic stranger", day(7), false, 3))

	// Ticked off, it keeps its place for the day, cannot be changed, and is taken up again with its day.
	f.atomic(a.keepTask, path, step(grant, "done", 2))
	f.atomic(a.keepTask, path, step(grant, "done", 2))
	told("done", ledger, "Synthetic grant "+day(6)+" done "+day(0)+" r3; Synthetic audit "+yearly(9)+" yearly r1; ")
	f.refused(409, stale, a.keepTask, path, step(grant, "done", 3))
	f.refused(409, stale, a.keepTask, path, task(grant, "Synthetic grant", day(7), false, 3))
	f.atomic(a.keepTask, path, step(grant, "open", 3))
	f.atomic(a.keepTask, path, step(grant, "open", 3))
	f.refused(409, stale, a.keepTask, path, step(grant, "open", 4))
	told("open again", ledger, "Synthetic grant "+day(6)+" r4; Synthetic audit "+yearly(9)+" yearly r1; ")

	// A yearly one is due the year after, and one nobody ticked off for years is not due in the past again.
	later := func(due string) string {
		return f.value("SELECT min(d)::date::text FROM generate_series(1,9) n,LATERAL (SELECT $1::date+make_interval(years=>n) AS d) y WHERE d>"+viennaDay, due)
	}
	f.atomic(a.keepTask, path, task(old, "Synthetic old duty", yearly(-800), true, 0))
	f.atomic(a.keepTask, path, step(old, "done", 1))
	f.atomic(a.keepTask, path, step(audit, "done", 1))
	if next := later(yearly(-800)); next <= day(0) || next > day(366) || later(yearly(9)) <= day(300) {
		t.Fatalf("due again on %s and %s", next, later(yearly(9)))
	}
	told("yearly done", ledger, "Synthetic old duty "+later(yearly(-800))+" yearly done "+day(0)+" r2; Synthetic grant "+day(6)+" r4; Synthetic audit "+later(yearly(9))+" yearly done "+day(0)+" r2; ")
	f.atomic(a.keepTask, path, step(old, "open", 2))
	f.atomic(a.keepTask, path, step(old, "gone", 3))
	f.atomic(a.keepTask, path, step(old, "gone", 3))
	f.refused(409, stale, a.keepTask, path, step(old, "done", 3))
	// A request that noted it, sent once more by now, does not bring it back.
	f.refused(409, stale, a.keepTask, path, task(old, "Synthetic old duty", yearly(-800), true, 0))
	f.refused(409, stale, a.keepTask, path, step(audit, "gone", 1))
	// From the day after it is one that waits.
	f.value("UPDATE own_tasks SET done_on=done_on-1 WHERE id=$1 RETURNING ''", audit)
	f.atomic(a.keepTask, path, step(audit, "done", 1))
	told("the day after", ledger, "Synthetic grant "+day(6)+" r4; Synthetic audit "+later(yearly(9))+" yearly r2; ")
	f.refused(409, stale, a.keepTask, path, step(audit, "open", 2))
	f.atomic(a.keepTask, path, task(audit, "Synthetic cash audit", yearly(8), true, 2))
	told("changed the day after", ledger, "Synthetic grant "+day(6)+" r4; Synthetic cash audit "+yearly(8)+" yearly r3; ")

	// What was ticked off stands last from the next day, for 30 days, and is then deleted.
	f.atomic(a.keepTask, path, step(grant, "done", 4))
	for _, age := range []struct {
		days       int
		told, left string
	}{{30, "Synthetic cash audit " + yearly(8) + " yearly r3; Synthetic grant " + day(6) + " done " + day(-30) + " r5; ", "2"}, {1, "Synthetic cash audit " + yearly(8) + " yearly r3; ", "1"}} {
		f.value("UPDATE own_tasks SET done_on=done_on-$2::int WHERE id=$1 RETURNING ''", grant, age.days)
		told("kept", ledger, age.told)
		if err := a.pruneTasks(t.Context()); err != nil {
			t.Fatal(err)
		}
		if left := f.value("SELECT count(*) FROM own_tasks"); left != age.left {
			t.Fatalf("%s tasks are left, want %s", left, age.left)
		}
	}

	// The log names each step and never the task.
	if logged := f.value(`SELECT string_agg(action||' '||n,', ' ORDER BY action) FROM (SELECT action,count(*) n FROM audit WHERE event=$1 AND action LIKE 'Aufgabe %' GROUP BY action) steps`, ledger); logged !=
		"Aufgabe eingetragen 3, Aufgabe erledigt 4, Aufgabe gelöscht 1, Aufgabe geändert 2, Aufgabe wieder offen 2" {
		t.Fatalf("the log says %q", logged)
	}
	if n := f.value("SELECT count(*) FROM audit WHERE concat_ws(' ',action,subject,changes) ~ 'Synthetic (grant|audit|cash audit|old duty)'"); n != "0" {
		t.Fatalf("the log has a task %s times", n)
	}

	for _, text := range []string{"", "  ab ", "🚒🚒", strings.Repeat("ß", mostTask+1)} {
		f.refused(422, "Say what is to be done (3–200 characters).", a.keepTask, path, task(uuid(), text, day(1), false, 0))
	}
	for _, due := range []string{"", "31.01.2027", "2027-02-30", "1999-12-31", "2100-01-01"} {
		f.refused(422, "Choose the day it has to be done by.", a.keepTask, path, task(uuid(), "Synthetic day", due, false, 0))
	}
	// Every year has the day a yearly one is due on; one that is due once may be due on any.
	f.refused(422, "Most years have no 29 February. Choose the day before or after.", a.keepTask, path, task(uuid(), "Synthetic leap day", "2044-02-29", true, 0))
	leap := uuid()
	f.atomic(a.keepTask, path, task(leap, "Synthetic leap day", "2044-02-29", false, 0))
	f.atomic(a.keepTask, path, step(leap, "gone", 1))
	f.refused(422, "Invalid input.", a.keepTask, path, task("grant", "Synthetic name", day(1), false, 0))
	f.refused(422, "Invalid input.", a.keepTask, path, step(audit, "later", 3))
	elsewhere := task(uuid(), "Synthetic fair task", day(1), false, 0)
	elsewhere.Event = fair
	f.refused(409, "This list is kept in the open cashbook of the current fiscal year.", a.keepTask, path, elsewhere)
	f.value("WITH filler AS (INSERT INTO own_tasks(id,task,due,yearly) SELECT gen_random_uuid(),'Synthetic filler',"+viennaDay+",false FROM generate_series(2,$1::int) RETURNING 1) SELECT count(*) FROM filler", mostTasks)
	const full = "The list holds at most 200 tasks."
	f.refused(409, full, a.keepTask, path, task(uuid(), "Synthetic too many", day(1), false, 0))
	// One ticked off is still on it: it can be taken up again.
	f.atomic(a.keepTask, path, step(f.value("SELECT id::text FROM own_tasks WHERE task='Synthetic filler' LIMIT 1"), "done", 1))
	f.refused(409, full, a.keepTask, path, task(uuid(), "Synthetic too many", day(1), false, 0))

	// Who only reads is not told of it, and changes nothing.
	login := "read-tasks@example.invalid"
	f.atomic(a.editAdminUser, "/api/admin/users/edit", changeAccount{Action: "create", Login: login, Label: "Synthetic reader", Role: roleRead,
		Password: secret(), CurrentPassword: os.Getenv("BONFIRE_ADMIN_PASSWORD"), Events: []string{ledger}, Reason: "Synthetic account"})
	f.cookie, f.reads = secret(), true
	f.value("INSERT INTO sessions(token,username,expires) VALUES($1,$2,now()+interval '1 hour') RETURNING username", hash(f.cookie), login)
	told("a reader", ledger, "nothing")
	_, err := f.request(t.Context(), a.keepTask, path, task(uuid(), "Synthetic reader", day(1), false, 0))
	wantProblem(t, "a reader", err, problem{403, bookkeepOnly})
}
