package main

import (
	"context"
	"net/http"
	"slices"
	"strings"

	"github.com/jackc/pgx/v5"
)

// The report for the general assembly sorts the bookings into groups, most of them by the words they
// were entered with (web/report-groups.js). What somebody chooses for one is kept beside the booking,
// so a closed year gets its groups too and stays as it is.

// reportGroups are the groups of both sides; the page offers each side its own.
var reportGroups = strings.Fields("clothing donations equipment events fees food grants honours members office operations other sales sponsors station training vehicles youth")

// chosenGroups gives the group chosen for a booking, by the booking's ID.
func (a *app) chosenGroups(ctx context.Context, _ http.ResponseWriter, r *http.Request) (any, error) {
	tx, err := a.db.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	d, err := workspaceAccess(ctx, tx, r, r.URL.Query().Get("event"), true)
	if err != nil {
		return nil, err
	}
	rows, err := tx.Query(ctx, "SELECT entry,report_group FROM report_groups WHERE event=$1", d.Event)
	if err != nil {
		return nil, err
	}
	chosen := map[string]string{}
	var entry, group string
	if _, err = pgx.ForEachRow(rows, []any{&entry, &group}, func() error {
		chosen[entry] = group
		return nil
	}); err != nil {
		return nil, err
	}
	return chosen, tx.Commit(ctx)
}

// chooseGroup keeps the group chosen for a booking; without one, the booking's words decide again.
func (a *app) chooseGroup(ctx context.Context, _ http.ResponseWriter, r *http.Request) (any, error) {
	var q struct{ Event, Entry, Group string }
	if err := read(r, &q); err != nil {
		return nil, err
	}
	if q.Group != "" && !slices.Contains(reportGroups, q.Group) {
		return nil, fail("Choose a group from the list.")
	}
	return a.besideBooks(ctx, r, q.Event, func(tx pgx.Tx, d device) error {
		if q.Group == "" {
			_, err := tx.Exec(ctx, "DELETE FROM report_groups WHERE event=$1 AND entry=$2", d.Event, q.Entry)
			return err
		}
		var there bool
		if err := tx.QueryRow(ctx, "SELECT EXISTS(SELECT FROM entries WHERE event=$1 AND id=$2 AND kind=ANY($3))", d.Event, q.Entry, journalKinds).Scan(&there); err != nil {
			return err
		}
		if !there {
			return problem{410, "This booking was deleted meanwhile. Open the report again."}
		}
		_, err := tx.Exec(ctx, `INSERT INTO report_groups(event,entry,report_group,recorded_by) VALUES($1,$2,$3,$4)
			ON CONFLICT (event,entry) DO UPDATE SET report_group=excluded.report_group,recorded_by=excluded.recorded_by,recorded_at=clock_timestamp()
			WHERE report_groups.report_group<>excluded.report_group`, d.Event, q.Entry, q.Group, d.User)
		return err
	})
}
