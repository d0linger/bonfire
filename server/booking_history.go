package main

import (
	"context"
	"errors"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5"
)

// A booking is corrected in place, but every operation that changed it is kept.
// Read back they say who entered it, what was corrected, when and why: also
// what came before it was moved here, or deleted and entered again.

// bookingStep is one of these operations with what the booking was after it.
type bookingStep struct {
	At time.Time
	By string
	// Did is "entered", "corrected", "deleted", "returned" for one entered again
	// after that, or "moved" here from the workspace From, which is left out
	// where the reader may not open it.
	Did  string
	From *bookingOrigin `json:",omitempty"`
	Kind string
	Data data
}

type bookingOrigin struct {
	Name    string
	General bool
}

// bookingMoves bounds how often a booking is followed to where it was before.
const bookingMoves = 20

func (a *app) bookingHistory(ctx context.Context, _ http.ResponseWriter, r *http.Request) (any, error) {
	tx, err := a.db.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	q := r.URL.Query()
	d, err := workspaceAccess(ctx, tx, r, q.Get("event"), true)
	if err != nil {
		return nil, err
	}
	if !seesReports(d.Role) {
		return nil, problem{403, "Write access is required."}
	}
	var found bool
	if err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT FROM entries WHERE event=$1 AND id=$2 AND kind=ANY($3))", d.Event, q.Get("booking"), money).Scan(&found); err != nil {
		return nil, err
	}
	if !found {
		return nil, problem{404, "This booking is no longer available."}
	}
	steps, err := bookingSteps(ctx, tx, d, q.Get("booking"))
	if err != nil {
		return nil, err
	}
	for i := range steps {
		projectData(&steps[i].Data, steps[i].Kind, d)
	}
	return steps, tx.Commit(ctx)
}

// bookingSteps are the operations of a booking, the first one first. An auditor
// reads none of a workspace they may not open: the move from there then comes
// first, without its name.
func bookingSteps(ctx context.Context, tx pgx.Tx, d device, target string) ([]bookingStep, error) {
	event := d.Event
	var steps []bookingStep
	for range bookingMoves {
		part, first, err := stepsHere(ctx, tx, event, target)
		if err != nil || len(part) == 0 {
			return steps, err
		}
		// What ended it here is told by what it went on with: a move is one step.
		if len(steps) > 0 && steps[0].Did == "moved" && part[len(part)-1].Did == "deleted" {
			part = part[:len(part)-1]
		}
		var from bookingOrigin
		var moved, open bool
		err = tx.QueryRow(ctx, `SELECT r.event::text,r.target,e.name,e.general_ledger,r.destination_operation IS NOT NULL,
				$2 OR EXISTS(SELECT FROM event_access g WHERE g.event=r.event AND g.username=$3)
			FROM entry_removals r JOIN event_records e ON e.id=r.event WHERE r.destination_operation=$1 OR r.returned=$1`, first, keepsBooks(d.Role), d.User).Scan(
			&event, &target, &from.Name, &from.General, &moved, &open)
		if errors.Is(err, pgx.ErrNoRows) {
			return append(part, steps...), nil
		}
		if err != nil {
			return nil, err
		}
		if len(part) > 0 {
			if part[0].Did = "returned"; moved {
				part[0].Did, part[0].From = "moved", &from
			}
			if !open {
				part[0].From = nil
			}
		}
		if !open {
			return append(part, steps...), nil
		}
		steps = append(part, steps...)
	}
	return steps, nil
}

// stepsHere are the operations of the booking in this one workspace, and the
// ID of the first. One that a decision on a conflict let in counts from that
// decision, with the details it was taken over with.
func stepsHere(ctx context.Context, tx pgx.Tx, event, target string) ([]bookingStep, string, error) {
	rows, err := tx.Query(ctx, `SELECT o.id::text,coalesce(j.recorded_at,o.recorded_at),
			coalesce((SELECT `+accountLabel+` FROM users u WHERE u.name=v.username),v.username),
			CASE WHEN j.id IS NULL AND o.outcome<>'Übernommen' THEN 'deleted' WHEN o.base=0 THEN 'entered' ELSE 'corrected' END,o.kind,coalesce(j.data,o.data)
		FROM operations o JOIN devices v ON v.id=o.device
		LEFT JOIN journal_history j ON j.event=o.event AND j.operation=o.id AND j.direction=1
		WHERE o.event=$1 AND o.target=$2 AND (o.outcome NOT IN ('Konflikt','Geklärt') OR j.id IS NOT NULL)
		ORDER BY coalesce(j.recorded_at,o.recorded_at),o.seq`, event, target)
	if err != nil {
		return nil, "", err
	}
	defer rows.Close()
	var steps []bookingStep
	first := ""
	for rows.Next() {
		var s bookingStep
		var id string
		if err = rows.Scan(&id, &s.At, &s.By, &s.Did, &s.Kind, &s.Data); err != nil {
			return nil, "", err
		}
		if first == "" {
			first = id
		}
		steps = append(steps, s)
	}
	return steps, first, rows.Err()
}
