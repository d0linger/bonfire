package main

import (
	"context"
	"errors"
	"slices"
	"strings"

	"github.com/jackc/pgx/v5"
)

type priorPeriod struct {
	ID, End string
	Actuals map[string]int64
}

// carryAccount names the account a balance is carried to. Without account
// assignment a workspace has one balance, whatever text its records name.
func carryAccount(account string, accounts bool) string {
	if accounts {
		return account
	}
	return ""
}

// validateCarry checks the carried openings among one workspace's records
// against the closings they came from.
func validateCarry(ctx context.Context, tx pgx.Tx, event string, accounts bool, rows []row) error {
	sources, matched := map[string]priorPeriod{}, map[string]bool{}
	for _, r := range rows {
		v := r.Data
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
		if source := v.Fields["yearSource"]; r.Kind == "opening" && source != "" && !matched[source] {
			ok, err := matchesPriorYear(ctx, tx, event, source)
			if err != nil {
				return err
			}
			if !ok {
				return fail("The carried opening balances do not add up to the prior-year closing. Correct them, or unlink them from it when editing.")
			}
			matched[source] = true
		}
		if r.Kind != "opening" || v.Fields["previous"] == "" {
			continue
		}
		src, ok := sources[v.Date]
		if !ok {
			var err error
			src, err = prior(ctx, tx, event, accounts, v.Date)
			if err != nil {
				return err
			}
			sources[v.Date] = src
		}
		amount, ok := src.Actuals[carryAccount(v.Account, accounts)]
		if !ok || src.ID != v.Fields["previous"] || v.Amount == nil || *v.Amount != amount {
			return fail("The carry-forward refers to a superseded closing. Check the source and amount before approval.")
		}
	}
	return nil
}

// combinedCarry refuses to carry a balance out of a closing while an opening
// still holds more than its own workspace's balance of that day. Before, one
// could take over those of all workspaces, so it may hold this one too. It is
// measured against the period closing it names, also when that was reopened or
// replaced since: the money it took over does not depend on that.
func combinedCarry(ctx context.Context, tx pgx.Tx, end string) error {
	rows, err := tx.Query(ctx, `SELECT e.name,j.event::text,p.id::text,coalesce(j.data->>'Account',''),coalesce((j.data->>'Amount')::bigint,0)
		FROM period_closures p JOIN entries j ON j.data->'Fields'->>'previous'=p.id::text JOIN events e ON e.id=j.event
		WHERE j.kind='opening' AND p.ends=$1 ORDER BY e.name,j.event,p.id`, end)
	if err != nil {
		return err
	}
	type carried struct {
		Name, Event, Closure, Account string
		Amount                        int64
	}
	found, err := pgx.CollectRows(rows, pgx.RowToStructByPos[carried])
	if err != nil {
		return err
	}
	var combined []string
	for len(found) > 0 {
		first, count := found[0], 0
		held, err := closureBalances(ctx, tx, first.Closure, first.Event, true)
		if err != nil {
			return err
		}
		// Account assignment may have been switched since, either way: the
		// openings hold the balances of their accounts, or together the total.
		var sum, total int64
		each := true
		for _, c := range found {
			if c.Event != first.Event || c.Closure != first.Closure {
				break
			}
			amount, ok := held[c.Account]
			each = each && ok && amount == c.Amount
			sum += c.Amount
			count++
		}
		found = found[count:]
		for _, amount := range held {
			total += amount
		}
		if !each && (len(held) == 0 || sum != total) && !slices.Contains(combined, first.Name) {
			combined = append(combined, first.Name)
		}
	}
	if len(combined) > 0 {
		return problem{409, "Correct the opening balances of these workspaces first; they still combine the balances of several: " + strings.Join(combined, ", ")}
	}
	return nil
}

// prior gives the balances a workspace carries out of the latest closing
// before a day. A period closing holds every workspace of its fiscal year, so
// only the workspace's own balances count, or, for a general cashbook that is
// not among them, those of the general cashbook it follows. With account
// assignment each keeps the account it was counted on; without it they are one
// total. A workspace the closing holds no balance of has none to carry.
func prior(ctx context.Context, tx pgx.Tx, event string, accounts bool, start string) (priorPeriod, error) {
	if !date(start) {
		return priorPeriod{}, fail("Invalid period start date.")
	}
	var p priorPeriod
	err := tx.QueryRow(ctx, "SELECT id::text,ends::text FROM period_closures WHERE ends<$1 AND reopened_at IS NULL ORDER BY ends DESC,version DESC LIMIT 1", start).Scan(&p.ID, &p.End)
	if errors.Is(err, pgx.ErrNoRows) {
		return p, fail("No approved closing is available for the previous period.")
	}
	if err != nil {
		return p, err
	}
	p.Actuals, err = closureBalances(ctx, tx, p.ID, event, accounts)
	if err == nil && len(p.Actuals) == 0 {
		err = fail("The previous closing holds no balance of this workspace. Enter the opening balance by hand.")
	}
	return p, err
}

// closureBalances gives what a period closing holds for one workspace, by
// account or as one total; prior tells which balances count as its own. Of
// several balances observed on an account the last one stands (balanceSpan).
func closureBalances(ctx context.Context, tx pgx.Tx, closure, event string, accounts bool) (map[string]int64, error) {
	rows, err := tx.Query(ctx, `WITH observed AS (
			SELECT e.id,e.general_ledger,(j->'Data'->>'Amount')::bigint AS amount,
				coalesce(j->'Data'->>'Account','') AS account,
				rank() OVER (PARTITION BY e.id,CASE WHEN p.account_mode THEN coalesce(j->'Data'->>'Account','') END
					ORDER BY j->'Data'->>'Date' DESC) AS place
			FROM period_closures p CROSS JOIN LATERAL jsonb_array_elements(p.snapshot) j
			JOIN devices d ON d.id::text=j->>'Device' JOIN events e ON e.id=d.event
			WHERE p.id::text=$1 AND j->>'Kind'='actual' AND j->'Data'->>'Amount' IS NOT NULL
		), counted AS (SELECT id,general_ledger,amount,CASE WHEN $3 THEN account ELSE '' END AS account FROM observed WHERE place=1)
		SELECT account,sum(amount)::bigint FROM counted
		WHERE id=$2 OR (general_ledger AND NOT EXISTS(SELECT FROM counted WHERE id=$2)
			AND EXISTS(SELECT FROM events WHERE id=$2 AND general_ledger))
		GROUP BY account`, closure, event, accounts)
	if err != nil {
		return nil, err
	}
	balances := map[string]int64{}
	var account string
	var amount int64
	_, err = pgx.ForEachRow(rows, []any{&account, &amount}, func() error {
		balances[account] = amount
		return nil
	})
	return balances, err
}
