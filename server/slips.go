package main

import (
	"context"
	"net/http"
	"strings"

	"github.com/jackc/pgx/v5"
)

// A receipt slip for the paper cashbook states a booking's journal number.
// The server numbers the bookings itself, as the reviewer's sheet does, and
// keeps the last print of each, so a shifted number shows the slip to print
// again.
// The client sends each slip as it printed it; the server records it only if
// the number and the booking's revision still hold.
type slipRequest struct {
	Event   string
	Entries []slipPrint
}

type slipPrint struct {
	ID       string
	Number   int64
	Revision int64
}

// The kinds a slip is printed for: money that came in or went out.
var slipKinds = strings.Fields("income expense refund deposit deposit-return payment donation reimbursement fee presale card")

func (a *app) printSlips(ctx context.Context, w http.ResponseWriter, r *http.Request) (any, error) {
	var q slipRequest
	if err := read(r, &q); err != nil {
		return nil, err
	}
	if !idPattern.MatchString(q.Event) || len(q.Entries) == 0 || len(q.Entries) > 1000 {
		return nil, fail("Select the bookings to print.")
	}
	seen := map[string]bool{}
	ids := make([]string, 0, len(q.Entries))
	for _, e := range q.Entries {
		if !key.MatchString(e.ID) || seen[e.ID] || e.Number <= 0 || e.Revision <= 0 {
			return nil, fail("Select the bookings to print.")
		}
		seen[e.ID] = true
		ids = append(ids, e.ID)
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
	rows, err := tx.Query(ctx, `WITH numbered AS (SELECT id,row_number() OVER (ORDER BY coalesce(data->>'Date',''),
			coalesce((data->>'PostingOrder')::numeric,0),id) AS number
		FROM settlement_entries WHERE event=$1 AND data->>'Amount' IS NOT NULL AND kind<>'wallet-link')
		SELECT j.id,n.number,j.revision FROM entries j JOIN numbered n ON n.id=j.id
		WHERE j.event=$1 AND j.id=ANY($2) AND j.kind=ANY($3) ORDER BY n.number`, q.Event, ids, slipKinds)
	if err != nil {
		return nil, err
	}
	printed, err := pgx.CollectRows(rows, pgx.RowToStructByPos[slipPrint])
	if err != nil {
		return nil, err
	}
	current := map[string]slipPrint{}
	for _, p := range printed {
		current[p.ID] = p
	}
	for _, e := range q.Entries {
		if current[e.ID] != e {
			return nil, problem{409, "A booking has changed or is no slip's. Reload the cashbook."}
		}
	}
	for _, p := range printed {
		if _, err = tx.Exec(ctx, `INSERT INTO slip_prints(id,event,entry,number,revision,printed_by) VALUES($1,$2,$3,$4,$5,$6)
			ON CONFLICT(event,entry) DO UPDATE SET number=excluded.number,revision=excluded.revision,printed_by=excluded.printed_by,printed_at=now()`,
			uuid(), q.Event, p.ID, p.Number, p.Revision, d.User); err != nil {
			return nil, err
		}
	}
	return printed, tx.Commit(ctx)
}

// slipState names, for each booking of the workspace that has a printed
// slip, the number and revision that slip states.
func slipState(ctx context.Context, tx pgx.Tx, event string) (map[string][2]int64, error) {
	rows, err := tx.Query(ctx, "SELECT entry,number,revision FROM slip_prints WHERE event=$1", event)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string][2]int64{}
	for rows.Next() {
		var entry string
		var number, revision int64
		if err = rows.Scan(&entry, &number, &revision); err != nil {
			return nil, err
		}
		out[entry] = [2]int64{number, revision}
	}
	return out, rows.Err()
}
