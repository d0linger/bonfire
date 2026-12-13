package main

import (
	"context"
	"errors"
	"net/http"
	"strings"

	"github.com/jackc/pgx/v5"
)

// The audit action of a copied event; its subject names the event copied.
const eventCopiedAction = "Veranstaltungsstruktur kopiert"

// The bookings and counts an event's financial statement is drawn from.
var statementKinds = []string{"wallet", "count", "supply", "skim", "cashback", "transfer", "return",
	"income", "presale", "payment", "sponsorship", "donation", "card", "deposit", "deposit-return",
	"refund", "expense", "reimbursement", "outlay", "fee"}

// previousEvent gives what last year's event needs for a comparison: its
// name and fiscal year, the bookings and counts of its financial statement,
// the cashbook bookings assigned to it and its settlement sheet's result.
//   - Last year's event is the one this event was copied from, when its
//     fiscal year began earlier; otherwise the one event of the same name in
//     the fiscal year before.
//   - Both events follow the rule of the events list: Admin and Write
//     accounts see every event, Read accounts the ones granted to them. An
//     event the account may not open is not named at all.
//   - Of each booking only the amounts and the fields the statement sorts
//     them by are given: no texts, contacts, notes or files.
//   - It only reads, and opens no device in the other event.
func (a *app) previousEvent(ctx context.Context, w http.ResponseWriter, r *http.Request) (any, error) {
	user, role, err := a.auth(ctx, r)
	if err != nil {
		return nil, err
	}
	current := r.URL.Query().Get("event")
	if !idPattern.MatchString(current) {
		return nil, fail("Select a workspace.")
	}
	tx, err := a.db.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	visible := func(event string) string {
		return strings.Replace(`($2 IN ('Admin','Write') OR EXISTS(SELECT FROM grants_event g WHERE g.event=%s AND g.username=$3))`, "%s", event, 1)
	}
	var found, general bool
	var previous string
	// A cashbook and an event outside a fiscal year have no last year's event.
	err = tx.QueryRow(ctx, `WITH cur AS (
			SELECT e.id,e.name,e.general_ledger,y.starts AS year_starts FROM events e LEFT JOIN fiscal_years y ON y.id=e.fiscal_year
			WHERE e.id=$1 AND `+visible("e.id")+`),
		copied AS (
			SELECT p.id FROM cur JOIN audit a ON a.event=cur.id AND a.action=$4
			JOIN events p ON p.id::text=a.subject JOIN fiscal_years py ON py.id=p.fiscal_year
			WHERE NOT cur.general_ledger AND NOT p.general_ledger AND py.starts<cur.year_starts ORDER BY a.id DESC LIMIT 1),
		named AS (
			SELECT min(p.id::text) AS id FROM cur JOIN events p ON p.name=cur.name AND NOT p.general_ledger
			WHERE NOT cur.general_ledger
			AND p.fiscal_year=(SELECT y.id FROM fiscal_years y WHERE y.ends<cur.year_starts ORDER BY y.ends DESC LIMIT 1)
			HAVING count(*)=1)
		SELECT EXISTS(SELECT FROM cur),coalesce((SELECT general_ledger FROM cur),false),
			coalesce((SELECT id::text FROM copied),(SELECT id FROM named),'')`,
		current, role, user, eventCopiedAction).Scan(&found, &general, &previous)
	if err != nil {
		return nil, err
	}
	if !found {
		return nil, problem{http.StatusForbidden, "You have no access to this workspace."}
	}
	out := map[string]any{}
	if general || previous == "" {
		return out, nil
	}
	var e event
	var yearName string
	err = tx.QueryRow(ctx, `SELECT e.id::text,e.name,e.starts::text,e.ends::text,e.closed,e.accounts,e.general_ledger,
			coalesce(e.fiscal_year::text,''),coalesce(y.name,'')
		FROM events e LEFT JOIN fiscal_years y ON y.id=e.fiscal_year WHERE e.id=$1 AND `+visible("e.id"),
		previous, role, user).Scan(&e.ID, &e.Name, &e.Starts, &e.Ends, &e.Closed, &e.Accounts, &e.General, &e.Year, &yearName)
	if errors.Is(err, pgx.ErrNoRows) {
		return out, nil
	}
	if err != nil {
		return nil, err
	}
	// The orders come from their columns, as settlement_entries gives them to
	// the event's own statement; the stored data does not carry them.
	rows, err := tx.Query(ctx, `SELECT id,kind,'',revision,jsonb_strip_nulls(jsonb_build_object(
			'Amount',data->'Amount','Date',data->'Date','PostingOrder',cash_order::text,'BalanceOrder',balance_order::text,'Phase',data->'Phase',
			'Method',data->'Method','Wallet',data->'Wallet','Account',data->'Account','To',data->'To',
			'Reference',data->'Reference','Retired',data->'Retired',
			'Fields',nullif(jsonb_strip_nulls(jsonb_build_object('countScope',data->'Fields'->'countScope',
				'claimType',data->'Fields'->'claimType')),'{}'::jsonb)))
		FROM entries WHERE event=$1 AND kind=ANY($2) ORDER BY id`, previous, statementKinds)
	if err != nil {
		return nil, err
	}
	entries, err := pgx.CollectRows(rows, pgx.RowToStructByPos[row])
	if err != nil {
		return nil, err
	}
	details := map[string]any{}
	if err = assignmentDetails(ctx, tx, device{Event: previous, Role: role, User: user}, details); err != nil {
		return nil, err
	}
	out["event"], out["yearName"], out["entries"] = e, yearName, entries
	out["assigned"], out["documented"] = details["assigned"], details["documented"]
	return out, nil
}
