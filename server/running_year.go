package main

import (
	"context"

	"github.com/jackc/pgx/v5"
)

// The brigade keeps some things beside its books that belong to no fiscal year: money given for a purpose
// (earmarked_funds.go) and what there is to do by a day (own_tasks.go). Each is one list for the installation, and the
// cashbook of the year that runs shows it.

// runs tells whether a workspace is the open cashbook of the fiscal year that runs, or of the last one
// while the next is not there.
func runs(ctx context.Context, tx pgx.Tx, event string) (running bool, err error) {
	err = tx.QueryRow(ctx, `SELECT coalesce((SELECT e.id=$1 AND NOT e.closed AND NOT y.closed FROM events e JOIN fiscal_years y ON y.id=e.fiscal_year
		WHERE e.general_ledger AND y.starts<=`+viennaDay+` ORDER BY y.starts DESC,`+ownCashbookFirst+` LIMIT 1),false)`, event).Scan(&running)
	return running, err
}

// keptWhereItRuns refuses a change of these lists from any other workspace.
func keptWhereItRuns(ctx context.Context, tx pgx.Tx, event string) error {
	running, err := runs(ctx, tx, event)
	if err == nil && !running {
		err = problem{409, "This list is kept in the open cashbook of the current fiscal year."}
	}
	return err
}

// listStale refuses a change of what somebody else has changed meanwhile.
var listStale = problem{409, "This was changed in the meantime. Look at it again."}

// onceListed tells whether something with the ID $1 was put on one of these lists before. What is off the list again does
// not come back with a request that is sent once more.
const onceListed = "EXISTS(SELECT FROM audit WHERE action IN ('Aufgabe eingetragen','Zweckgebundenes Geld eingetragen') AND subject=$1::text)"

// keptBeside adds the lists to what the page of that cashbook is told, and nothing anywhere else.
func keptBeside(ctx context.Context, tx pgx.Tx, event string, out map[string]any) error {
	running, err := runs(ctx, tx, event)
	if err != nil || !running {
		return err
	}
	if out["earmarked"], err = earmarkedFunds(ctx, tx); err != nil {
		return err
	}
	out["tasks"], err = ownTasks(ctx, tx)
	return err
}
