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

type balanceCheckRequest struct {
	ID, Event, Day string
	Amounts        map[string]int64
}

// balanceChecks answers with the accounts a check compares and the latest check, after a POST with
// the one it recorded. Only a cashbook kept as a total has accounts to check: with account
// assignment the books hold each account's balance themselves. The server keeps what was stated and
// no verdict; the page compares it with the bookings, as one entered later may settle a difference.
func (a *app) balanceChecks(ctx context.Context, _ http.ResponseWriter, r *http.Request) (any, error) {
	q, write, opts := balanceCheckRequest{Event: r.URL.Query().Get("event")}, r.Method == http.MethodPost, pgx.TxOptions{}
	if !write {
		opts = pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly}
	} else if err := read(r, &q); err != nil {
		return nil, err
	}
	if !idPattern.MatchString(q.Event) {
		return nil, fail("Select a workspace.")
	}
	tx, err := a.db.BeginTx(ctx, opts)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	var user string
	if write {
		var d device
		if d, err = lockOnlineEvent(ctx, tx, r, q.Event); err == nil && !keepsBooks(d.Role) {
			err = problem{403, "Write access is required."}
		}
		user = d.User
	} else {
		_, err = bookkeeper(ctx, tx, r, false)
	}
	if err != nil {
		return nil, err
	}
	rows, err := tx.Query(ctx, `SELECT a.id::text,a.name,0::bigint FROM fire_accounts a WHERE a.active AND EXISTS(
			SELECT FROM fire_account_links l JOIN events e ON e.id=l.event
			WHERE l.account=a.id AND e.id=$1 AND e.general_ledger AND NOT e.accounts) ORDER BY lower(a.name)`, q.Event)
	if err != nil {
		return nil, err
	}
	accounts, err := pgx.CollectRows(rows, pgx.RowToStructByPos[statedBalance])
	if err != nil {
		return nil, err
	}
	if write {
		if err = q.record(ctx, tx, user, accounts); err != nil {
			return nil, err
		}
	}
	latest, err := latestBalanceCheck(ctx, tx, q.Event)
	if err != nil {
		return nil, err
	}
	return map[string]any{"accounts": accounts, "check": latest}, tx.Commit(ctx)
}

// record keeps the check, once however often it is sent: the page names it by an ID of its own.
func (q balanceCheckRequest) record(ctx context.Context, tx pgx.Tx, user string, accounts []statedBalance) error {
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
	// All accounts or none: one left out would read as a difference.
	if len(accounts) == 0 || len(q.Amounts) != len(accounts) {
		return problem{409, "The accounts have changed. Reload the overview."}
	}
	sum := int64(0)
	for _, account := range accounts {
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
		WHERE c.id=(SELECT id FROM balance_checks WHERE event=$1 ORDER BY counted_on DESC,cash_order DESC LIMIT 1)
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
