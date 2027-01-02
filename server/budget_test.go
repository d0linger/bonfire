package main

import (
	"fmt"
	"os"
	"strings"
	"testing"
)

// The plan for a fiscal year goes by the groups of the report for the general assembly. One from before that names
// categories; it is read as it is, until a page that knows the groups saves over it.
func TestYearPlan(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	const path = "/api/years/budget"
	open := func(name, year string) (string, string) {
		id := f.atomic(a.years, "/api/years", fiscalYear{Name: name, Starts: year + "-01-01", Ends: year + "-12-31"}).(fiscalYear).ID
		return id, f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", id)
	}
	year, ledger := open("Synthetic planned year", "1985")
	other, _ := open("Synthetic other year", "1990")
	plan := func(revision int64, grouped bool, income, expenses map[string]int64) yearBudget {
		return yearBudget{Year: year, Revision: revision, Income: income, Expenses: expenses, Grouped: grouped}
	}
	told := func(want string) {
		t.Helper()
		out, err := f.request(t.Context(), a.budget, path+"?year="+year, nil)
		if err != nil {
			t.Fatal(err)
		}
		if p := out.(yearBudget); fmt.Sprint(p.Revision, p.Grouped, p.Income, p.Expenses) != want {
			t.Fatalf("the plan is %v %v %v %v, want %s", p.Revision, p.Grouped, p.Income, p.Expenses, want)
		}
	}
	none := map[string]int64{}
	told("0 false map[] map[]")
	f.atomic(a.saveBudget, path, plan(0, false, map[string]int64{" Subsidy ": 700, "Nothing": 0}, map[string]int64{"Training": 200}))
	told("1 false map[Subsidy:700] map[Training:200]")

	// By groups: those of the report, what has none, and a category that is one of its own.
	f.atomic(a.saveBudget, path, plan(1, true, map[string]int64{"grants": 600000, "donations": 0, "": 5000}, map[string]int64{"equipment": 380000, "= Hall ": 100, "=Hall": 50}))
	told("2 true map[:5000 grants:600000] map[=Hall:150 equipment:380000]")
	if logged := f.value("SELECT string_agg(action,', ') FROM audit WHERE event=$1 AND subject=$2 AND action LIKE 'Jahresplan%'", ledger, year); logged != "Jahresplan gespeichert, Jahresplan gespeichert" {
		t.Fatalf("the log says %q", logged)
	}
	const wrong, changed = "Enter each planned amount as a category of up to 100 characters and a valid amount.", "The plan has been changed in the meantime. Open it again."
	for _, lines := range []map[string]int64{{"hall": 1}, {"=": 1}, {"= ": 1}, {"grants": -1}, {"grants": maxPlanned + 1}, {"=a": maxPlanned, "= a": 1}, {"=" + strings.Repeat("x", 101): 1}} {
		f.refused(422, wrong, a.saveBudget, path, plan(2, true, lines, none))
		f.refused(422, wrong, a.saveBudget, path, plan(2, true, none, lines))
	}
	// Saved elsewhere since it was read, or on a page that takes its groups for categories.
	f.refused(409, changed, a.saveBudget, path, plan(1, true, none, none))
	f.refused(409, changed, a.saveBudget, path, plan(2, false, map[string]int64{"grants": 1}, none))
	told("2 true map[:5000 grants:600000] map[=Hall:150 equipment:380000]")

	// Whoever reads the year's reports reads its plan, and only who keeps the books writes it.
	mine := f.cookie
	accounts := map[string]string{}
	for _, role := range []string{roleWrite, roleAudit, roleRead} {
		login := strings.ToLower(role) + "-1985@example.invalid"
		f.atomic(a.editAdminUser, "/api/admin/users/edit", changeAccount{Action: "create", Login: login, Label: "Synthetic " + role, Role: role, Until: map[bool]string{true: viennaToday()}[role == roleAudit],
			Password: secret(), CurrentPassword: os.Getenv("BONFIRE_ADMIN_PASSWORD"), Events: map[bool][]string{true: {ledger}}[role != roleWrite], Reason: "Synthetic account"})
		accounts[role] = secret()
		f.value("INSERT INTO sessions(token,username,expires) VALUES($1,$2,now()+interval '1 hour') RETURNING username", hash(accounts[role]), login)
	}
	for role, cookie := range accounts {
		f.cookie, f.reads = cookie, !keepsBooks(role)
		for id, opens := range map[string]bool{year: role != roleRead, other: role == roleWrite} {
			if _, err := f.request(t.Context(), a.budget, path+"?year="+id, nil); (err == nil) != opens {
				t.Errorf("%s reads the plan of %s: %v", role, map[bool]string{true: "its year", false: "another year"}[id == year], err)
			}
		}
		_, err := f.request(t.Context(), a.saveBudget, path, plan(2, true, map[string]int64{"members": 100}, none))
		if keepsBooks(role) != (err == nil) {
			t.Errorf("%s writes the plan: %v", role, err)
		}
	}
	f.cookie, f.reads = mine, false
	told("3 true map[members:100] map[]")

	// A closed year keeps its plan.
	f.value("UPDATE fiscal_years SET closed=true WHERE id=$1 RETURNING id::text", year)
	f.refused(409, "The fiscal year or cashbook is closed. Reopen it before editing.", a.saveBudget, path, plan(3, true, none, none))
	told("3 true map[members:100] map[]")
}
