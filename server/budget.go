package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
)

// yearBudget is the general cashbook's plan for a fiscal year: planned income
// and expenses per category, in cents. A category "" is the one of bookings
// without a category.
type yearBudget struct {
	Year             string
	Revision         int64
	Income, Expenses map[string]int64
}

const maxBudgetLines = 200

// budget gives a fiscal year's plan to the accounts that keep the books.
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
	if _, err = bookkeeper(ctx, tx, r, false); err != nil {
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
	plan := map[string]map[string]int64{"Income": {}, "Expenses": {}}
	for side, lines := range map[string]map[string]int64{"Income": in.Income, "Expenses": in.Expenses} {
		if len(lines) > maxBudgetLines {
			return nil, fail("Plan at most 200 categories on each side.")
		}
		for name, cents := range lines {
			name = strings.TrimSpace(name)
			if utf8.RuneCountInString(name) > 100 || cents < 0 || cents > 999999999999 {
				return nil, fail("Enter each planned amount as a category of up to 100 characters and a valid amount.")
			}
			// Names that differ only in spaces count as one category, whose
			// total is held to the same limit.
			if cents > 0 {
				plan[side][name] += cents
				if plan[side][name] > 999999999999 {
					return nil, fail("Enter each planned amount as a category of up to 100 characters and a valid amount.")
				}
			}
		}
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
	var closed bool
	var ledger, user string
	err = tx.QueryRow(ctx, `SELECT y.budget_revision,y.closed OR e.closed,e.id::text
		FROM fiscal_years y JOIN events e ON e.fiscal_year=y.id AND e.general_ledger
		WHERE y.id=$1 ORDER BY EXISTS(SELECT FROM audit a WHERE a.event=e.id AND a.action='Geschäftsjahr angelegt' AND a.subject=y.id::text) DESC,e.id
		LIMIT 1 FOR UPDATE OF y FOR SHARE OF e`, in.Year).Scan(&revision, &closed, &ledger)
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
	if revision != in.Revision {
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
