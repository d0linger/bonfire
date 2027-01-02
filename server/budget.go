package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"slices"
	"strings"

	"github.com/jackc/pgx/v5"
)

// yearBudget is the general cashbook's plan for a fiscal year: planned income
// and expenses in cents. Grouped, its lines are the groups of the report for
// the general assembly (report_groups.go): "" stands for bookings without one,
// "=Name" for a category that is a group of its own. A plan from before that
// names categories, "" the bookings without one; the page reads both.
type yearBudget struct {
	Year             string
	Revision         int64
	Income, Expenses map[string]int64
	Grouped          bool
}

const (
	maxBudgetLines = 200
	maxPlanned     = 999999999999
)

// planLine is the key a line of a plan is kept under, and whether it may be.
func planLine(name string, grouped bool) (string, bool) {
	name = strings.TrimSpace(name)
	if !grouped {
		return name, chars(name) <= 100
	}
	if category, own := strings.CutPrefix(name, "="); own {
		category = strings.TrimSpace(category)
		return "=" + category, category != "" && chars(category) <= 100
	}
	return name, name == "" || slices.Contains(reportGroups, name)
}

// budget gives a fiscal year's plan to whoever reads the year's reports.
func (a *app) budget(ctx context.Context, w http.ResponseWriter, r *http.Request) (any, error) {
	year := r.URL.Query().Get("year")
	if !idPattern.MatchString(year) {
		return nil, fail("Select a fiscal year.")
	}
	tx, err := a.db.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	if err = readsYear(ctx, tx, r, year); err != nil {
		return nil, err
	}
	out := yearBudget{Year: year}
	var stored []byte
	err = tx.QueryRow(ctx, "SELECT budget,budget_revision FROM fiscal_years WHERE id=$1", year).Scan(&stored, &out.Revision)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, problem{404, "Fiscal year not found."}
	}
	if err != nil {
		return nil, err
	}
	if err = json.Unmarshal(stored, &out); err != nil {
		return nil, err
	}
	out.Year = year
	if out.Income == nil {
		out.Income = map[string]int64{}
	}
	if out.Expenses == nil {
		out.Expenses = map[string]int64{}
	}
	return out, nil
}

// saveBudget replaces a fiscal year's plan, based on the revision read. A
// closed fiscal year or cashbook keeps its plan.
func (a *app) saveBudget(ctx context.Context, w http.ResponseWriter, r *http.Request) (any, error) {
	var in yearBudget
	if err := read(r, &in); err != nil {
		return nil, err
	}
	if !idPattern.MatchString(in.Year) {
		return nil, fail("Select a fiscal year.")
	}
	sides := map[string]map[string]int64{"Income": {}, "Expenses": {}}
	for side, lines := range map[string]map[string]int64{"Income": in.Income, "Expenses": in.Expenses} {
		if len(lines) > maxBudgetLines {
			return nil, fail("Plan at most 200 categories on each side.")
		}
		for name, cents := range lines {
			line, ok := planLine(name, in.Grouped)
			// Names that differ only in spaces count as one category, whose
			// total is held to the same limit.
			if !ok || cents < 0 || cents > maxPlanned-sides[side][line] {
				return nil, fail("Enter each planned amount as a category of up to 100 characters and a valid amount.")
			}
			if cents > 0 {
				sides[side][line] += cents
			}
		}
	}
	plan := map[string]any{"Income": sides["Income"], "Expenses": sides["Expenses"]}
	if in.Grouped {
		plan["Grouped"] = true
	}
	stored, err := json.Marshal(plan)
	if err != nil {
		return nil, err
	}
	tx, err := a.db.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	if err = requireBookkeeper(ctx, tx, r); err != nil {
		return nil, err
	}
	// The shared accounting lock first, as every writer takes it: a close,
	// which holds it exclusively, then runs wholly before or after the save.
	if _, err = tx.Exec(ctx, "SELECT pg_advisory_xact_lock_shared(751025)"); err != nil {
		return nil, err
	}
	var revision int64
	var closed, grouped bool
	var ledger, user string
	err = tx.QueryRow(ctx, `SELECT y.budget_revision,y.closed OR e.closed,y.budget ? 'Grouped',e.id::text
		FROM fiscal_years y JOIN events e ON e.fiscal_year=y.id AND e.general_ledger
		WHERE y.id=$1 ORDER BY EXISTS(SELECT FROM audit a WHERE a.event=e.id AND a.action='Geschäftsjahr angelegt' AND a.subject=y.id::text) DESC,e.id
		LIMIT 1 FOR UPDATE OF y FOR SHARE OF e`, in.Year).Scan(&revision, &closed, &grouped, &ledger)
	if err == nil {
		// The account after the year and its cashbook, in the order a
		// booking takes its workspace and then its account.
		user, err = bookkeeper(ctx, tx, r, true)
	}
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, problem{404, "Fiscal year not found."}
	}
	if err != nil {
		return nil, err
	}
	if closed {
		return nil, problem{409, "The fiscal year or cashbook is closed. Reopen it before editing."}
	}
	// A page from before the groups takes them for categories.
	if revision != in.Revision || (grouped && !in.Grouped) {
		return nil, problem{409, "The plan has been changed in the meantime. Open it again."}
	}
	if _, err = tx.Exec(ctx, "UPDATE fiscal_years SET budget=$2,budget_revision=budget_revision+1 WHERE id=$1", in.Year, stored); err != nil {
		return nil, err
	}
	if err = audit(ctx, tx, ledger, user, "Jahresplan gespeichert", in.Year); err != nil {
		return nil, err
	}
	return map[string]int64{"Revision": revision + 1}, tx.Commit(ctx)
}
