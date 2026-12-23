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
	"refund", "expense", "reimbursement", "outlay", "fee", "payout"}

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
	found, general, previous, err := previousEventOf(ctx, tx, current, role, user)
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
		FROM events e LEFT JOIN fiscal_years y ON y.id=e.fiscal_year WHERE e.id=$1 AND `+eventVisible("e.id"),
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

// eventVisible is the events list's rule for an event, with the role as $2
// and the account as $3.
func eventVisible(event string) string {
	return strings.Replace(`($2 IN ('Admin','Write') OR EXISTS(SELECT FROM grants_event g WHERE g.event=%s AND g.username=$3))`, "%s", event, 1)
}

// previousEventOf finds last year's event of an event the account may open:
// the one it was copied from, when its fiscal year began earlier, otherwise
// the one event of the same name in the fiscal year before. A cashbook and an
// event outside a fiscal year have none.
func previousEventOf(ctx context.Context, tx pgx.Tx, current, role, user string) (found, general bool, previous string, err error) {
	err = tx.QueryRow(ctx, `WITH cur AS (
			SELECT e.id,e.name,e.general_ledger,y.starts AS year_starts FROM events e LEFT JOIN fiscal_years y ON y.id=e.fiscal_year
			WHERE e.id=$1 AND `+eventVisible("e.id")+`),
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
	return found, general, previous, err
}

// renewal is one of last year's sponsorship receivables, as a new one starts.
type renewal struct {
	Contact, ContactLabel, Label, ClaimType string
	Amount                                  int64
	// Archived: its contact is archived and was merged into none.
	Archived bool
}

// sponsorRenewals lists last year's sponsorship receivables of an event for
// the accounts that keep the books, so this year's can start from them. A
// removed or retired receivable is left out; a contact is named only while it
// is not archived.
func (a *app) sponsorRenewals(ctx context.Context, w http.ResponseWriter, r *http.Request) (any, error) {
	user, role, err := a.auth(ctx, r)
	if err != nil {
		return nil, err
	}
	if !keepsBooks(role) {
		return nil, problem{http.StatusForbidden, "Only accounts that keep the books can renew sponsorships."}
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
	found, general, previous, err := previousEventOf(ctx, tx, current, role, user)
	if err != nil {
		return nil, err
	}
	if !found {
		return nil, problem{http.StatusForbidden, "You have no access to this workspace."}
	}
	out := map[string]any{"sponsors": []renewal{}}
	if general || previous == "" {
		return out, nil
	}
	var name string
	if err = tx.QueryRow(ctx, "SELECT name FROM events WHERE id=$1", previous).Scan(&name); err != nil {
		return nil, err
	}
	// An archived contact cannot be chosen again. One merged into another
	// contact renews as the contact the merges led to, through each merge of
	// a merge; any other renews by its text alone.
	rows, err := tx.Query(ctx, `SELECT coalesce(CASE WHEN NOT coalesce((c.data->>'Retired')::boolean,false) THEN c.id WHEN m.id IS NOT NULL THEN m.id END,''),
			coalesce(CASE WHEN NOT coalesce((c.data->>'Retired')::boolean,false) THEN c.data->>'Label' WHEN m.id IS NOT NULL THEN m.data->>'Label' END,''),
			coalesce(e.data->>'Label',''),coalesce(e.data->'Fields'->>'claimType',''),coalesce((e.data->>'Amount')::bigint,0),
			coalesce((c.data->>'Retired')::boolean,false) AND m.id IS NULL
		FROM entries e LEFT JOIN directory c ON c.id=e.data->>'Contact'
		LEFT JOIN LATERAL (WITH RECURSIVE chain(id,depth) AS (SELECT c.data->'Fields'->>'mergedInto',1
				UNION ALL SELECT d.data->'Fields'->>'mergedInto',chain.depth+1 FROM chain JOIN directory d ON d.id=chain.id
				WHERE coalesce((d.data->>'Retired')::boolean,false) AND chain.depth<32)
			SELECT d.id,d.data FROM chain JOIN directory d ON d.id=chain.id WHERE NOT coalesce((d.data->>'Retired')::boolean,false)
			ORDER BY chain.depth LIMIT 1) m ON true
		WHERE e.event=$1 AND e.kind='sponsorship' AND NOT coalesce((e.data->>'Retired')::boolean,false)
			AND coalesce(e.data->'Fields'->>'pledge','')<>'Zurückgezogen'
		ORDER BY lower(coalesce(c.data->>'Label',e.data->>'Label')),e.id`, previous)
	if err != nil {
		return nil, err
	}
	list, err := pgx.CollectRows(rows, pgx.RowToStructByPos[renewal])
	if err != nil {
		return nil, err
	}
	out["event"], out["sponsors"] = name, list
	return out, nil
}
