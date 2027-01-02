package main

import (
	"context"
	"errors"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5"
)

// A deleted booking stays in the record of its removal, with its receipts. It
// comes back as a new booking, under the checks of any booking entered now: at
// once with Undo, or later from the list of deleted bookings.

// removedBookingRows are the bookings deleted from a workspace that have not
// come back: neither moved to another one nor removed with a wallet.
const removedBookingRows = `entry_removals r JOIN operations o ON o.id=r.operation
	WHERE r.event=$1 AND o.kind=ANY($2) AND r.went_with IS NULL AND r.destination_operation IS NULL AND r.returned IS NULL`

type removedBooking struct {
	// ID is the operation that removed the booking; Decision opens the reason
	// given for it, which only administrators read (decision_evidence.go).
	ID, Kind string
	Data     data
	Receipts bool
	By       string
	At       time.Time
	Decision string
}

func (a *app) removedBookings(ctx context.Context, _ http.ResponseWriter, r *http.Request) (any, error) {
	tx, err := a.db.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	d, err := workspaceAccess(ctx, tx, r, r.URL.Query().Get("event"), true)
	if err != nil {
		return nil, err
	}
	if !keepsBooks(d.Role) {
		return nil, problem{403, "Write access is required."}
	}
	rows, err := tx.Query(ctx, `WITH reasons AS MATERIALIZED (SELECT a.subject,max(a.id)::text AS id
			FROM decision_evidence e JOIN audit a ON a.id=e.audit_id WHERE $3 AND a.event=$1 GROUP BY a.subject)
		SELECT o.id::text,o.kind,o.data,EXISTS(SELECT FROM entry_removals w WHERE w.event=r.event AND w.went_with=r.target),
			(SELECT coalesce((SELECT `+accountLabel+` FROM users u WHERE u.name=v.username),v.username) FROM devices v WHERE v.id=o.device),o.recorded_at,
			coalesce((SELECT id FROM reasons WHERE subject=o.id::text),'')
		FROM `+removedBookingRows+` ORDER BY o.recorded_at DESC,o.id`, d.Event, bookingKinds, d.Role == roleAdmin)
	if err != nil {
		return nil, err
	}
	list, err := pgx.CollectRows(rows, pgx.RowToStructByPos[removedBooking])
	if err != nil {
		return nil, err
	}
	for i := range list {
		projectData(&list[i].Data, list[i].Kind, d)
	}
	return list, tx.Commit(ctx)
}

// returnBooking enters a deleted booking again, with the receipts deleted with
// it. Asked for once more, as after a lost answer, it names the same booking.
func (a *app) returnBooking(ctx context.Context, _ http.ResponseWriter, r *http.Request) (any, error) {
	var q struct{ Event, Removal string }
	if err := read(r, &q); err != nil {
		return nil, err
	}
	if !idPattern.MatchString(q.Event) || !idPattern.MatchString(q.Removal) {
		return nil, fail("Select a deleted booking.")
	}
	tx, err := a.db.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	d, err := lockOnlineEvent(ctx, tx, r, q.Event)
	if err != nil {
		return nil, err
	}
	if !keepsBooks(d.Role) {
		return nil, problem{403, "Write access is required."}
	}
	booking := op{ID: uuid(), Target: uuid()}
	var target, back string
	var revision int64
	var place *int64
	err = tx.QueryRow(ctx, `SELECT r.target,o.base,o.kind,o.data,coalesce(b.id,''),
			CASE WHEN NOT EXISTS(SELECT FROM balance_checks c WHERE c.event=r.event AND c.created_at>o.recorded_at) THEN r.cash_order END
		FROM entry_removals r JOIN operations o ON o.id=r.operation
		LEFT JOIN operations n ON n.id=r.returned LEFT JOIN entries b ON b.event=n.event AND b.id=n.target
		WHERE r.event=$1 AND r.operation=$2 AND o.kind=ANY($3) AND r.went_with IS NULL AND r.destination_operation IS NULL
			AND (r.returned IS NULL OR b.id IS NOT NULL)`,
		d.Event, q.Removal, bookingKinds).Scan(&target, &revision, &booking.Kind, &booking.Data, &back, &place)
	// So does one that came back and was deleted once more: that is another removal.
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, problem{404, "This deleted booking is no longer available."}
	}
	if err != nil {
		return nil, err
	}
	if back != "" {
		return map[string]string{"ID": back}, nil
	}
	if d.Closed {
		return nil, problem{409, "This workspace is closed."}
	}
	contact := booking.Data.Contact
	if err = currentContact(ctx, tx, &booking.Data); err != nil {
		return nil, err
	}
	// Nothing may have been settled, reported or approved over it since.
	if err = entryChangeAllowed(ctx, tx, d, row{ID: booking.Target, Kind: booking.Kind, Data: booking.Data}, false); err != nil {
		return nil, err
	}
	if err = accept(ctx, tx, &d, booking); err != nil {
		var refused problem
		if errors.As(err, &refused) && refused.message == conflictRefused {
			return nil, problem{409, "Something this booking names, such as its account, wallet or receivable, is no longer there. Enter it as a new booking."}
		}
		return nil, err
	}
	rows, err := tx.Query(ctx, `SELECT o.data FROM entry_removals r JOIN operations o ON o.id=r.operation
		WHERE r.event=$1 AND r.went_with=$2 ORDER BY r.cash_order`, d.Event, target)
	if err != nil {
		return nil, err
	}
	receipts, err := pgx.CollectRows(rows, pgx.RowTo[data])
	if err != nil {
		return nil, err
	}
	if err = attachReceipts(ctx, tx, &d, booking.Target, receipts); err != nil {
		return nil, err
	}
	// Back in its place, no other booking changes its number, and a slip that
	// was up to date still is. Without one it is the latest of its day: removed
	// before places were kept, or new to a check of the cash made without it. Its
	// slip then states an earlier number and is among those to print again. One
	// that names a contact merged since is not taken over.
	if _, err = tx.Exec(ctx, "UPDATE entries SET cash_order=coalesce($3,cash_order) WHERE event=$1 AND id=$2", d.Event, booking.Target, place); err != nil {
		return nil, err
	}
	if _, err = tx.Exec(ctx, `INSERT INTO slip_prints(id,event,entry,number,revision,printed_by,printed_at)
		SELECT gen_random_uuid(),event,$3,number,1,printed_by,printed_at FROM slip_prints WHERE event=$1 AND entry=$2 AND revision=$4 AND $5`,
		d.Event, target, booking.Target, revision, contact == booking.Data.Contact); err != nil {
		return nil, err
	}
	// What was stated in place of its receipt and what an auditor asked are its own again.
	if _, err = tx.Exec(ctx, `WITH questions AS (UPDATE booking_questions SET entry=$3 WHERE event=$1 AND entry=$2)
		UPDATE own_receipts SET entry=$3 WHERE event=$1 AND entry=$2`, d.Event, target, booking.Target); err != nil {
		return nil, err
	}
	if _, err = tx.Exec(ctx, "UPDATE entry_removals SET returned=$3 WHERE event=$1 AND target=$2", d.Event, target, booking.ID); err != nil {
		return nil, err
	}
	if _, err = tx.Exec(ctx, "UPDATE devices SET last_seq=$1,last_seen=now() WHERE id=$2", d.Last, d.ID); err != nil {
		return nil, err
	}
	if err = audit(ctx, tx, d.Event, d.User, "Gelöschte Buchung erneut erfasst", booking.ID); err != nil {
		return nil, err
	}
	return map[string]string{"ID": booking.Target}, tx.Commit(ctx)
}

// currentContact names the contact kept where the booking's own one was merged
// into another since; an archived one takes no booking.
func currentContact(ctx context.Context, tx pgx.Tx, v *data) error {
	if v.Contact == "" {
		return nil
	}
	var archived bool
	err := tx.QueryRow(ctx, `WITH RECURSIVE chain AS (SELECT $1::text AS id,0 AS step
			UNION ALL SELECT l.kept,c.step+1 FROM chain c JOIN contact_merge_links l ON l.duplicate=c.id WHERE c.step<100)
		SELECT d.id,coalesce((d.data->>'Retired')::boolean,false) FROM chain c JOIN directory d ON d.id=c.id ORDER BY c.step DESC LIMIT 1`, v.Contact).Scan(&v.Contact, &archived)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err == nil && archived {
		return problem{409, "The contact of this booking has been archived. Restore the contact first."}
	}
	return err
}
