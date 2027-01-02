package main

import (
	"context"
	"errors"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5"
)

// An expense without a receipt is not always waiting for one: it was lost, or
// there never was any, as for bank charges. What is stated in its place stands
// beside the booking, which keeps its revision, its number and a slip printed
// for it: an own receipt, made from the booking to be printed and signed
// (web/own-receipt.js), or that none is needed. Either has its reason.

const (
	proofOwn  = "own"
	proofNone = "none"
	// mostReason is as much as the line on the printed sheet holds.
	mostReason = 200
)

// ownReceipt is what is stated in place of a booking's receipt.
type ownReceipt struct {
	Proof, Reason, By string
	At                time.Time
}

// ownReceipts gives them by their bookings.
func ownReceipts(ctx context.Context, tx pgx.Tx, event string) (map[string]ownReceipt, error) {
	rows, err := tx.Query(ctx, `SELECT o.entry,o.proof,o.reason,`+accountLabel+`,o.recorded_at FROM own_receipts o
		JOIN entries b ON b.event=o.event AND b.id=o.entry JOIN users u ON u.name=o.recorded_by WHERE o.event=$1`, event)
	if err != nil {
		return nil, err
	}
	stated := map[string]ownReceipt{}
	var booking string
	var one ownReceipt
	_, err = pgx.ForEachRow(rows, []any{&booking, &one.Proof, &one.Reason, &one.By, &one.At}, func() error {
		stated[booking] = one
		return nil
	})
	return stated, err
}

// ownReceiptRequest has in Was the time of the statement that the page shows, and nothing where it shows none.
type ownReceiptRequest struct {
	Event, Booking, Proof, Reason string
	Was                           time.Time
}

// stateOwnReceipt keeps what stands in for the receipt of a booking, or corrects it. Without a Proof it is taken back.
// What somebody else has stated meanwhile, or taken back, is looked at first.
func (a *app) stateOwnReceipt(ctx context.Context, _ http.ResponseWriter, r *http.Request) (any, error) {
	var q ownReceiptRequest
	if err := read(r, &q); err != nil {
		return nil, err
	}
	q.Reason = trimmed(q.Reason)
	if q.Proof != "" && q.Proof != proofOwn && q.Proof != proofNone {
		return nil, fail("Invalid input.")
	}
	if q.Proof != "" && (chars(q.Reason) < 3 || chars(q.Reason) > mostReason) {
		return nil, fail("Enter the reason (3–200 characters).")
	}
	return a.besideBooks(ctx, r, q.Event, func(tx pgx.Tx, d device) error {
		need, err := receiptNeeded(ctx, tx, d, q.Booking)
		if err != nil {
			return err
		}
		if !need.usual {
			return fail("Only the receipt of an expense can be replaced.")
		}
		var was ownReceipt
		err = tx.QueryRow(ctx, "SELECT proof,reason,recorded_at FROM own_receipts WHERE event=$1 AND entry=$2", d.Event, q.Booking).Scan(&was.Proof, &was.Reason, &was.At)
		switch {
		case err != nil && !errors.Is(err, pgx.ErrNoRows):
			return err
		case q.Proof == was.Proof && (q.Proof == "" || q.Reason == was.Reason):
			// Sent again after an answer that got lost.
			return nil
		case !q.Was.Equal(was.At):
			return problem{409, "This was changed in the meantime. Look at it again."}
		case q.Proof == "":
			return takeOwnReceiptBack(ctx, tx, d, q.Booking, was.Proof)
		case need.filed && (was.Proof == "" || q.Proof == proofNone):
			return problem{409, "This booking has a receipt by now."}
		}
		return q.keep(ctx, tx, d)
	})
}

func (q ownReceiptRequest) keep(ctx context.Context, tx pgx.Tx, d device) error {
	// Nobody has to send the receipt any more. One that came is looked at first: it may be the one that was missing.
	if err := waitingInTurn(ctx, tx); err != nil {
		return err
	}
	if _, came, err := endRequest(ctx, tx, d.Event, q.Booking); err != nil {
		return err
	} else if came {
		return receiptCame
	}
	if _, err := tx.Exec(ctx, `INSERT INTO own_receipts(event,entry,proof,reason,recorded_by) VALUES($1,$2,$3,$4,$5)
		ON CONFLICT (event,entry) DO UPDATE SET proof=excluded.proof,reason=excluded.reason,recorded_by=excluded.recorded_by,recorded_at=clock_timestamp()`,
		d.Event, q.Booking, q.Proof, q.Reason, d.User); err != nil {
		return err
	}
	action := "Eigenbeleg ausgestellt"
	if q.Proof == proofNone {
		action = "Kein Beleg nötig"
	}
	return requestNoted(ctx, tx, d.Event, d.User, action, q.Booking)
}

// takeOwnReceiptBack leaves the booking without what was stated.
func takeOwnReceiptBack(ctx context.Context, tx pgx.Tx, d device, booking, proof string) error {
	if _, err := tx.Exec(ctx, "DELETE FROM own_receipts WHERE event=$1 AND entry=$2", d.Event, booking); err != nil {
		return err
	}
	action := "Eigenbeleg entfernt"
	if proof == proofNone {
		action = "Beleg wieder nötig"
	}
	return requestNoted(ctx, tx, d.Event, d.User, action, booking)
}
