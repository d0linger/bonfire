package main

import (
	"context"
	"fmt"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5"
)

// statedBalance is one brigade account and, in a check, what it held in cents.
type statedBalance struct {
	ID, Name string
	Amount   int64
}

// balanceCheck is what the accounts of a general cashbook held on a day, read from the statement
// or counted. Order tells the bookings of that day entered before it (entries.cash_order).
type balanceCheck struct {
	Day      string
	Order    int64 `json:",string"`
	Accounts []statedBalance
}

// cashState is what the general cashbook's overview checks: its accounts, and the latest check.
type cashState struct {
	Accounts []statedBalance
	Check    *balanceCheck
}

type balanceCheckRequest struct {
	ID, Event, Day string
	Amounts        map[string]int64
}

// cashToCheck gives what a check of the cash compares; nil for any workspace but a general cashbook
// kept as a total, as with account assignment the books hold each account's balance themselves. The
// server keeps what was stated and no verdict; the page compares it with the bookings, as one
// entered later may settle a difference.
func cashToCheck(ctx context.Context, tx pgx.Tx, event string) (*cashState, error) {
	var total bool
	if err := tx.QueryRow(ctx, "SELECT general_ledger AND NOT accounts FROM events WHERE id=$1", event).Scan(&total); err != nil || !total {
		return nil, err
	}
	rows, err := tx.Query(ctx, `SELECT a.id::text,a.name,0::bigint FROM fire_accounts a WHERE a.active
		AND EXISTS(SELECT FROM fire_account_links l WHERE l.account=a.id AND l.event=$1) ORDER BY lower(a.name)`, event)
	if err != nil {
		return nil, err
	}
	accounts, err := pgx.CollectRows(rows, pgx.RowToStructByPos[statedBalance])
	if err != nil {
		return nil, err
	}
	latest, err := latestBalanceCheck(ctx, tx, event)
	return &cashState{accounts, latest}, err
}

// saveBalanceCheck records what every account held on a day.
func (a *app) saveBalanceCheck(ctx context.Context, _ http.ResponseWriter, r *http.Request) (any, error) {
	var q balanceCheckRequest
	if err := read(r, &q); err != nil {
		return nil, err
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
	if err = q.record(ctx, tx, d.User); err != nil {
		return nil, err
	}
	return map[string]bool{"saved": true}, tx.Commit(ctx)
}

// record keeps the check, once however often it is sent: the page names it by an ID of its own.
func (q balanceCheckRequest) record(ctx context.Context, tx pgx.Tx, user string) error {
	if _, err := time.Parse(time.DateOnly, q.Day); err != nil || !idPattern.MatchString(q.ID) {
		return fail("Choose a day of the fiscal year.")
	}
	var recorded, open, within bool
	var order int64
	// Where the page is, a day may begin before the server's.
	if err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT FROM balance_checks WHERE id=$3),NOT e.closed AND NOT coalesce(y.closed,false),
			$2::date BETWEEN e.starts AND least(e.ends,current_date+1),nextval('cash_posting_order')
		FROM events e LEFT JOIN fiscal_years y ON y.id=e.fiscal_year WHERE e.id=$1`, q.Event, q.Day, q.ID).Scan(&recorded, &open, &within, &order); err != nil || recorded {
		return err
	}
	if !open {
		return problem{409, "This workspace is closed."}
	}
	if !within {
		return fail("Choose a day of the fiscal year.")
	}
	cash, err := cashToCheck(ctx, tx, q.Event)
	if err != nil {
		return err
	}
	// All accounts or none: one left out would read as a difference.
	if cash == nil || len(cash.Accounts) == 0 || len(q.Amounts) != len(cash.Accounts) {
		return problem{409, "The accounts have changed. Reload the overview."}
	}
	sum := int64(0)
	for _, account := range cash.Accounts {
		amount, stated := q.Amounts[account.ID]
		if !stated {
			return problem{409, "The accounts have changed. Reload the overview."}
		}
		if amount < 0 || amount > 999999999999 {
			return fail("Check the balance.")
		}
		sum += amount
		if _, err := tx.Exec(ctx, "INSERT INTO balance_checks(id,account,event,counted_on,amount,cash_order,checked_by) VALUES($1,$2,$3,$4,$5,$6,$7)",
			q.ID, account.ID, q.Event, q.Day, amount, order, user); err != nil {
			return err
		}
	}
	return audit(ctx, tx, q.Event, user, "Kassa geprüft", fmt.Sprintf("%s · %d Cent", q.Day, sum))
}

// latestBalanceCheck is the check of the latest day, the last one of it; nil before the first.
func latestBalanceCheck(ctx context.Context, tx pgx.Tx, event string) (*balanceCheck, error) {
	rows, err := tx.Query(ctx, `SELECT c.counted_on::text,c.cash_order,a.id::text,a.name,c.amount
		FROM balance_checks c JOIN fire_accounts a ON a.id=c.account
		WHERE c.event=$1 AND c.id=(SELECT id FROM balance_checks WHERE event=$1 ORDER BY counted_on DESC,cash_order DESC LIMIT 1)
		ORDER BY lower(a.name)`, event)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var latest *balanceCheck
	for rows.Next() {
		var c balanceCheck
		var account statedBalance
		if err = rows.Scan(&c.Day, &c.Order, &account.ID, &account.Name, &account.Amount); err != nil {
			return nil, err
		}
		if latest == nil {
			latest = &c
		}
		latest.Accounts = append(latest.Accounts, account)
	}
	return latest, rows.Err()
}
