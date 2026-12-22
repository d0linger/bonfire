package main

import (
	"context"
	"errors"
	"github.com/jackc/pgx/v5"
)

type priorPeriod struct {
	ID, End string
	Actuals map[string]int64
}

// validateCarry checks the carried openings among one workspace's records
// against the closings they came from.
func validateCarry(ctx context.Context, tx pgx.Tx, event string, rows []row) error {
	sources := map[string]priorPeriod{}
	for _, r := range rows {
		v := r.Data
		if r.Kind == "opening" && v.Fields["yearSource"] != "" && v.Fields["yearStamp"] == "" {
			// Corrected, but not in line with the closing's total yet.
			return fail("The prior-year closing has changed. Check and correct the opening balance before closing.")
		}
		if r.Kind == "opening" && v.Fields["yearSource"] != "" && v.Fields["yearPeriod"] == "" {
			var current bool
			if err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT FROM events e WHERE e.id=$1 AND e.closed
				AND (SELECT max(version)::text FROM event_closures WHERE event=e.id)=$2)`,
				v.Fields["yearSource"], v.Fields["yearStamp"]).Scan(&current); err != nil {
				return err
			}
			if !current {
				return fail("The prior-year closing has changed. Check and correct the opening balance before closing.")
			}
		}
		if source := v.Fields["yearPeriod"]; r.Kind == "opening" && source != "" {
			var active bool
			if err := tx.QueryRow(ctx, "SELECT EXISTS(SELECT FROM period_closures WHERE id=$1 AND reopened_at IS NULL)", source).Scan(&active); err != nil {
				return err
			}
			if !active {
				return fail("The source fiscal year has reopened. Verify the opening balance before approval.")
			}
		}
		if r.Kind != "opening" || v.Fields["previous"] == "" {
			continue
		}
		src, ok := sources[v.Date]
		if !ok {
			var err error
			src, err = prior(ctx, tx, event, v.Date)
			if err != nil {
				return err
			}
			sources[v.Date] = src
		}
		amount, ok := src.Actuals[v.Account]
		if !ok || src.ID != v.Fields["previous"] || v.Amount == nil || *v.Amount != amount {
			return fail("The carry-forward refers to a superseded closing. Check the source and amount before approval.")
		}
	}
	return nil
}

// prior gives the balances a workspace carries out of the latest closing
// before a day. A period closing holds every workspace of its fiscal year, so
// only the workspace's own balances count, or, for a general cashbook that is
// not among them, those of the general cashbook it follows. Each keeps the
// account it was counted on, also once account assignment is switched off. A
// workspace the closing holds no balance of has none to carry.
func prior(ctx context.Context, tx pgx.Tx, event, start string) (priorPeriod, error) {
	if !date(start) {
		return priorPeriod{}, fail("Invalid period start date.")
	}
	p, err := priorBalances(ctx, tx, event, start)
	if err != nil {
		return p, err
	}
	if p.ID == "" {
		return p, fail("No approved closing is available for the previous period.")
	}
	if len(p.Actuals) == 0 {
		return p, fail("The previous closing holds no balance of this workspace. Enter the opening balance by hand.")
	}
	return p, nil
}

// priorBalances finds the latest closing in force before a day, without an ID
// if there is none, and what it holds for one workspace, by account.
func priorBalances(ctx context.Context, tx pgx.Tx, event, start string) (priorPeriod, error) {
	var p priorPeriod
	err := tx.QueryRow(ctx, "SELECT id::text,ends::text FROM period_closures WHERE ends<$1 AND reopened_at IS NULL ORDER BY ends DESC,version DESC LIMIT 1", start).Scan(&p.ID, &p.End)
	if errors.Is(err, pgx.ErrNoRows) {
		return p, nil
	}
	if err != nil {
		return p, err
	}
	rows, err := tx.Query(ctx, `WITH counted AS (
			SELECT e.id,e.general_ledger,(j->'Data'->>'Amount')::bigint AS amount,
				coalesce(j->'Data'->>'Account','') AS account
			FROM period_closures p CROSS JOIN LATERAL jsonb_array_elements(p.snapshot) j
			JOIN devices d ON d.id::text=j->>'Device' JOIN events e ON e.id=d.event
			WHERE p.id::text=$1 AND j->>'Kind'='actual' AND j->'Data'->>'Amount' IS NOT NULL)
		SELECT account,sum(amount)::bigint FROM counted
		WHERE id=$2 OR (general_ledger AND NOT EXISTS(SELECT FROM counted WHERE id=$2)
			AND EXISTS(SELECT FROM events WHERE id=$2 AND general_ledger))
		GROUP BY account`, p.ID, event)
	if err != nil {
		return p, err
	}
	p.Actuals = map[string]int64{}
	var account string
	var amount int64
	_, err = pgx.ForEachRow(rows, []any{&account, &amount}, func() error {
		p.Actuals[account] = amount
		return nil
	})
	return p, err
}
