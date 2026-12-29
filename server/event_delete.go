package main

import (
	"context"
	"errors"
	"net/http"

	"github.com/jackc/pgx/v5"
)

func (a *app) deleteEvent(ctx context.Context, w http.ResponseWriter, r *http.Request) (any, error) {
	// Check only says whether the event could be deleted once its entries and
	// assignments are removed, so nothing is removed for an event that stays.
	var in struct {
		Event string
		Check bool
	}
	if err := read(r, &in); err != nil {
		return nil, err
	}
	if !idPattern.MatchString(in.Event) {
		return nil, fail("Select an event.")
	}
	tx, err := a.db.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	// Coordinate the removal of access grants with account changes, snapshot
	// creation and financial writes (including postponed device submissions).
	if err = requireBookkeeper(ctx, tx, r); err != nil {
		return nil, err
	}
	if _, err = tx.Exec(ctx, "SELECT pg_advisory_xact_lock(751025)"); err != nil {
		return nil, err
	}
	user, err := bookkeeper(ctx, tx, r, true)
	if err != nil {
		return nil, err
	}
	var general, closed, deleted bool
	err = tx.QueryRow(ctx, `SELECT general_ledger,closed,deleted_at IS NOT NULL
		FROM event_records WHERE id=$1 FOR UPDATE`, in.Event).Scan(&general, &closed, &deleted)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, problem{404, "Unknown event."}
	}
	if err != nil {
		return nil, err
	}
	if deleted {
		if in.Check {
			return map[string]string{"blocker": ""}, tx.Commit(ctx)
		}
		return true, tx.Commit(ctx)
	}
	if general {
		return nil, problem{409, "The general cashbook belongs to the fiscal year and cannot be deleted."}
	}
	// An event added closed to a closed fiscal year has no closing record and
	// no entries; it can be deleted as long as no booking is assigned to it,
	// even where a closed period covers its days.
	var documented bool
	if closed {
		if err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT FROM event_closures WHERE event=$1)", in.Event).Scan(&documented); err != nil {
			return nil, err
		}
		if documented {
			if in.Check {
				return map[string]string{"blocker": "This event is closed."}, nil
			}
			return nil, problem{409, "This event is closed."}
		}
		// Only an administrator adds it, so only an administrator removes it.
		var admin bool
		if err = tx.QueryRow(ctx, "SELECT coalesce((SELECT role='Admin' FROM users WHERE name=$1),false)", user).Scan(&admin); err != nil {
			return nil, err
		}
		if !admin {
			if in.Check {
				return map[string]string{"blocker": "Only an administrator can delete a closed event without a closing record."}, nil
			}
			return nil, problem{403, "Only an administrator can delete a closed event without a closing record."}
		}
	}
	var blocker string
	err = tx.QueryRow(ctx, `SELECT CASE
		WHEN NOT $3 AND EXISTS(SELECT FROM event_bookings WHERE event=e.id) THEN 'Remove the cashbook bookings assigned to this event first.'
		WHEN EXISTS(SELECT FROM event_documented_results WHERE event=e.id) THEN 'Remove the result of its settlement sheet first.'
		WHEN EXISTS(SELECT FROM originals WHERE event=e.id) THEN 'This event has issued original documents.'
		WHEN EXISTS(SELECT FROM donation_reports WHERE event=e.id) THEN 'This event has saved donation reviews.'
		WHEN EXISTS(SELECT FROM event_closures WHERE event=e.id) THEN 'A documented closing record exists for this event.'
		WHEN NOT $2 AND EXISTS(SELECT FROM period_closures p WHERE p.reopened_at IS NULL
			AND (p.fiscal_year IS NULL OR p.fiscal_year=e.fiscal_year)
			AND p.ends>=e.starts AND p.starts<=e.ends) THEN 'This event belongs to a closed period.'
		WHEN EXISTS(SELECT FROM devices WHERE event=e.id AND NOT online_actor AND NOT sealed) THEN 'Prepared devices still have open offline entry for this event.'
		WHEN EXISTS(SELECT FROM operations WHERE event=e.id AND outcome='Konflikt') THEN 'Resolve the open entry conflicts first.'
		WHEN NOT $3 AND EXISTS(SELECT FROM entries WHERE event=e.id) THEN 'This event still has entries. Remove or transfer eligible entries first.'
		ELSE '' END FROM events e WHERE e.id=$1`, in.Event, closed && !documented, in.Check).Scan(&blocker)
	if err != nil {
		return nil, err
	}
	// Removing everything first goes entry by entry, so the check also names
	// what that removal would stop at, before anything is removed.
	if in.Check && blocker == "" {
		err = tx.QueryRow(ctx, `SELECT CASE
			WHEN EXISTS(SELECT FROM entries WHERE event=$1 AND (NOT kind=ANY($2) AND id NOT IN (SELECT id FROM (`+bookingReceipts+`) receipts)
				OR id LIKE 'import:%' OR id LIKE 'settlement:%' OR id=$3 OR coalesce(data->'Fields'->>'previous','')<>''))
				THEN 'Some entries of this event belong to a dedicated workflow, such as documents, imports or settlements. Handle them there first.'
			WHEN EXISTS(SELECT FROM entries WHERE event=$1 AND kind='price' AND coalesce(data->>'Status','')='Freigegeben')
				THEN 'An approved item price remains linked to its price version. Set it back to Draft with Edit on the Prices page first.'
			WHEN EXISTS(SELECT FROM wallet_receipt_links WHERE (event=$1 OR source_event=$1) AND amount>0)
				THEN 'Release the wallet allocations of this event first.'
			WHEN EXISTS(SELECT FROM fire_account_links WHERE event=$1) THEN 'This account is linked to a fire brigade account.'
			-- An entry dated in a closed period stays, as protectedPeriod decides.
			WHEN EXISTS(SELECT FROM entries j JOIN events e ON e.id=j.event JOIN period_closures p ON p.reopened_at IS NULL
				AND (p.fiscal_year IS NULL OR p.fiscal_year=e.fiscal_year)
				WHERE j.event=$1 AND CASE WHEN j.data->>'Date' ~ '^\d{4}-\d{2}-\d{2}$' THEN (j.data->>'Date')::date END BETWEEN p.starts AND p.ends)
				THEN 'This entry belongs to a closed period.'
			WHEN EXISTS(SELECT FROM period_closures c JOIN entries p ON p.event=$1 AND p.kind='period' AND p.id=c.period_id)
				THEN 'A closing record already exists for this period.'
			ELSE '' END`, in.Event, removableKinds, pooledSettlement, bookingKinds).Scan(&blocker)
		if err != nil {
			return nil, err
		}
	}
	if in.Check {
		return map[string]string{"blocker": blocker}, nil
	}
	if blocker != "" {
		return nil, problem{409, blocker}
	}
	if _, err = tx.Exec(ctx, `UPDATE users SET account_revision=account_revision+1
		WHERE name IN (SELECT username FROM grants_event WHERE event=$1)`, in.Event); err != nil {
		return nil, err
	}
	if _, err = tx.Exec(ctx, "DELETE FROM grants_event WHERE event=$1", in.Event); err != nil {
		return nil, err
	}
	if _, err = tx.Exec(ctx, "UPDATE event_records SET deleted_at=now() WHERE id=$1", in.Event); err != nil {
		return nil, err
	}
	if err = audit(ctx, tx, in.Event, user, "Leere Veranstaltung gelöscht", in.Event); err != nil {
		return nil, err
	}
	return true, tx.Commit(ctx)
}
