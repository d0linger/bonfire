package main

import (
	"context"
	"errors"
	"net/http"
	"strings"

	"github.com/jackc/pgx/v5"
)

// Money given for a purpose, such as a donation for a piece of equipment, is part of the balance and yet
// not free to spend. It is noted beside the bookings and changes none of them: the overview takes it off
// what is free (web/free-money.js). It outlives its fiscal year, so there is one list, and the cashbook of
// the year that runs shows it.

const (
	mostPurpose = 120
	mostFunds   = 100
)

// runs tells whether a workspace is the open cashbook of the fiscal year that runs, or of the last one
// while the next is not there.
func runs(ctx context.Context, tx pgx.Tx, event string) (running bool, err error) {
	err = tx.QueryRow(ctx, `SELECT coalesce((SELECT e.id=$1 AND NOT e.closed AND NOT y.closed FROM events e JOIN fiscal_years y ON y.id=e.fiscal_year
		WHERE e.general_ledger AND y.starts<=`+viennaDay+` ORDER BY y.starts DESC,`+ownCashbookFirst+` LIMIT 1),false)`, event).Scan(&running)
	return running, err
}

// earmarkedFund is an amount in cents kept for a purpose, and the day it was noted.
type earmarkedFund struct {
	ID, Purpose      string
	Amount, Revision int64
	Since            string
}

// earmarkedFunds gives them for the cashbook of the year that runs, and nil for any other workspace.
func earmarkedFunds(ctx context.Context, tx pgx.Tx, event string) ([]earmarkedFund, error) {
	if running, err := runs(ctx, tx, event); err != nil || !running {
		return nil, err
	}
	rows, err := tx.Query(ctx, `SELECT id::text,purpose,amount,revision,(recorded_at AT TIME ZONE 'Europe/Vienna')::date::text
		FROM earmarked_funds ORDER BY recorded_at,id`)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[earmarkedFund])
}

type fundRequest struct {
	Event, ID, Purpose string
	Amount, Revision   int64
	Gone               bool
}

// keepFund notes money for a purpose, corrects it or takes it off the list.
func (a *app) keepFund(ctx context.Context, _ http.ResponseWriter, r *http.Request) (any, error) {
	var q fundRequest
	if err := read(r, &q); err != nil {
		return nil, err
	}
	q.Purpose = strings.TrimSpace(q.Purpose)
	switch {
	case !idPattern.MatchString(q.ID):
		return nil, fail("Invalid input.")
	case q.Gone:
	case short(q.Purpose, 3) || chars(q.Purpose) > mostPurpose:
		return nil, fail("Say what the money is for (3–120 characters).")
	case q.Amount < 1 || q.Amount > maxPlanned:
		return nil, fail("Enter an amount greater than zero.")
	}
	return a.besideBooks(ctx, r, q.Event, func(tx pgx.Tx, d device) error {
		if running, err := runs(ctx, tx, d.Event); err != nil {
			return err
		} else if !running {
			return problem{409, "This list is kept in the open cashbook of the current fiscal year."}
		}
		return q.keep(ctx, tx, d)
	})
}

func (q fundRequest) keep(ctx context.Context, tx pgx.Tx, d device) error {
	action, change := "Zweckgebundenes Geld geändert", "UPDATE earmarked_funds SET purpose=$3,amount=$4,revision=revision+1 WHERE id=$1 AND revision=$2"
	with := []any{q.ID, q.Revision, q.Purpose, q.Amount}
	switch {
	case q.Gone:
		action, change, with = "Zweckgebundenes Geld nicht mehr gebunden", "DELETE FROM earmarked_funds WHERE id=$1 AND revision=$2", with[:2]
	case q.Revision == 0:
		var full bool
		if err := tx.QueryRow(ctx, "SELECT count(*)>=$1 FROM earmarked_funds WHERE id<>$2", mostFunds, q.ID).Scan(&full); err != nil {
			return err
		}
		if full {
			return problem{409, "The list holds at most 100 amounts."}
		}
		action, change, with = "Zweckgebundenes Geld eingetragen", "INSERT INTO earmarked_funds(id,purpose,amount) VALUES($1,$2,$3) ON CONFLICT (id) DO NOTHING", []any{q.ID, q.Purpose, q.Amount}
	}
	tag, err := tx.Exec(ctx, change, with...)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 1 {
		return requestNoted(ctx, tx, d.Event, d.User, action, q.ID)
	}
	// Sent again after an answer that got lost, it is as it should be.
	var now earmarkedFund
	err = tx.QueryRow(ctx, "SELECT purpose,amount FROM earmarked_funds WHERE id=$1", q.ID).Scan(&now.Purpose, &now.Amount)
	gone := errors.Is(err, pgx.ErrNoRows)
	switch {
	case err != nil && !gone:
		return err
	case gone != q.Gone || !gone && (now.Purpose != q.Purpose || now.Amount != q.Amount):
		return problem{409, "This was changed in the meantime. Look at it again."}
	}
	return nil
}
