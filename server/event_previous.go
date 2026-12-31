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

// comparedWords is a text typed by hand, such as the event a document names,
// as sameWords in web/domain.js compares it: in any case, and with any run of
// spaces as one.
func comparedWords(text string) string {
	return "lower(btrim(regexp_replace(coalesce(" + text + ",''),'[[:space:]\u00a0]+',' ','g')))"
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

// renewal is a sponsorship receivable: one of last year, as a new one starts
// from it, or one of this year in another workspace, which may have renewed it.
type renewal struct {
	ID, Contact, ContactLabel, Label, ClaimType string
	Amount                                      int64
	Lines                                       []position `json:",omitempty"`
	// Of one of last year its date, and what was paid of it, in cents: a
	// letter that asks the sponsor again thanks for what was given.
	Date string `json:",omitempty"`
	Paid int64  `json:",omitempty"`
	// Archived: its contact is archived and was merged into none.
	Archived bool
	// Event: the event it was for. Named: its document names that event;
	// otherwise a payment of it is assigned to the event.
	Event string
	Named bool
	// Renews: the receivable of last year it was created from.
	Renews string `json:",omitempty"`
	// Here: it stands in the list of the workspace asking.
	Here bool
	// Space: the workspace that holds it, General when that is a cashbook.
	Space   string
	General bool
	earlier bool
}

// sponsorRenewals lists last year's sponsorship receivables for the accounts
// that keep the books, so this year's can start from them: a general cashbook
// has those of the cashbook of the fiscal year before; an event has those of
// last year's event and those of that year's cashbook that were for it.
//   - All receivables of both fiscal years are given, those of last year with a
//     mark on the ones listed here: whether a sponsor was asked again is judged
//     over the whole year, wherever the receivable was entered. The accounts
//     that keep the books see every workspace.
//   - A withdrawn pledge is not offered again. A contact is named only while
//     it is not archived.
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
	// Last year: that of last year's event, or of the cashbook before this one.
	out := map[string]any{"sponsors": []renewal{}, "others": []renewal{}}
	var from, last, this string
	err = tx.QueryRow(ctx, `SELECT CASE WHEN $3 THEN y.name ELSE p.name END,y.id::text,c.fiscal_year::text
		FROM events c LEFT JOIN fiscal_years cy ON cy.id=c.fiscal_year LEFT JOIN events p ON p.id::text=$2
		JOIN fiscal_years y ON y.id=CASE WHEN $3 THEN (SELECT b.id FROM fiscal_years b WHERE b.ends<cy.starts ORDER BY b.ends DESC LIMIT 1) ELSE p.fiscal_year END
		WHERE c.id=$1`, current, previous, general).Scan(&from, &last, &this)
	if errors.Is(err, pgx.ErrNoRows) {
		return out, nil
	}
	if err != nil {
		return nil, err
	}
	// A receivable paid for several events counts for the one with the first
	// ID, as web/sponsor-renewals.js takes it for this workspace.
	// An archived contact cannot be chosen again. One merged into another
	// contact renews as the contact the merges led to, through each merge of
	// a merge; any other renews by its text alone.
	rows, err := tx.Query(ctx, `WITH spaces AS (SELECT id,name,general_ledger,fiscal_year::text=$2 AS earlier FROM events
			WHERE fiscal_year::text IN ($2,$3) AND id<>$1),
		assigned AS (SELECT p.event,p.data->>'Reference' AS claim,(array_agg(x.name ORDER BY x.id))[1] AS name,bool_or(x.id::text=$4) AS previous
			FROM spaces w JOIN entries p ON p.event=w.id AND p.kind='payment'
			JOIN event_bookings b ON b.ledger=p.event AND b.entry=p.id JOIN events x ON x.id=b.event
			WHERE w.general_ledger GROUP BY 1,2),
		paid AS (SELECT p.event,p.data->>'Reference' AS claim,sum((p.data->>'Amount')::bigint)::bigint AS cents
			FROM spaces w JOIN entries p ON p.event=w.id AND p.kind='payment' WHERE w.earlier GROUP BY 1,2)
		SELECT w.id::text||'/'||e.id,
			coalesce(CASE WHEN NOT coalesce((c.data->>'Retired')::boolean,false) THEN c.id WHEN m.id IS NOT NULL THEN m.id END,''),
			coalesce(CASE WHEN NOT coalesce((c.data->>'Retired')::boolean,false) THEN c.data->>'Label' WHEN m.id IS NOT NULL THEN m.data->>'Label' END,''),
			coalesce(e.data->>'Label',''),coalesce(e.data->'Fields'->>'claimType',''),coalesce((e.data->>'Amount')::bigint,0),
			CASE WHEN jsonb_typeof(e.data->'Lines')='array' THEN e.data->'Lines' END,
			coalesce((c.data->>'Retired')::boolean,false) AND m.id IS NULL,
			CASE WHEN NOT w.general_ledger THEN w.name ELSE coalesce(nullif(btrim(e.data->'Fields'->>'event'),''),a.name,'') END,
			w.general_ledger AND coalesce(btrim(e.data->'Fields'->>'event'),'')<>'',coalesce(e.data->'Fields'->>'renews',''),
			w.earlier AND CASE WHEN $4='' THEN w.general_ledger ELSE w.id::text=$4 OR w.general_ledger
				AND (coalesce(a.previous,false) OR `+comparedWords("e.data->'Fields'->>'event'")+"="+comparedWords("$5::text")+`) END,
			w.name,w.general_ledger,w.earlier,CASE WHEN w.earlier THEN coalesce(e.data->>'Date','') ELSE '' END,coalesce(p.cents,0)
		FROM spaces w JOIN entries e ON e.event=w.id AND e.kind='sponsorship'
		LEFT JOIN assigned a ON a.event=e.event AND a.claim=e.id
		LEFT JOIN paid p ON p.event=e.event AND p.claim=e.id
		LEFT JOIN directory c ON c.id=e.data->>'Contact'
		LEFT JOIN LATERAL (WITH RECURSIVE chain(id,depth) AS (SELECT c.data->'Fields'->>'mergedInto',1
				UNION ALL SELECT d.data->'Fields'->>'mergedInto',chain.depth+1 FROM chain JOIN directory d ON d.id=chain.id
				WHERE coalesce((d.data->>'Retired')::boolean,false) AND chain.depth<32)
			SELECT d.id,d.data FROM chain JOIN directory d ON d.id=chain.id WHERE NOT coalesce((d.data->>'Retired')::boolean,false)
			ORDER BY chain.depth LIMIT 1) m ON true
		WHERE NOT coalesce((e.data->>'Retired')::boolean,false)
			AND NOT (w.earlier AND coalesce(e.data->'Fields'->>'pledge','')='Zurückgezogen')
		ORDER BY lower(coalesce(c.data->>'Label',e.data->>'Label')),w.id,e.id`, current, last, this, previous, from)
	if err != nil {
		return nil, err
	}
	all, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (v renewal, err error) {
		err = row.Scan(&v.ID, &v.Contact, &v.ContactLabel, &v.Label, &v.ClaimType, &v.Amount, &v.Lines, &v.Archived,
			&v.Event, &v.Named, &v.Renews, &v.Here, &v.Space, &v.General, &v.earlier, &v.Date, &v.Paid)
		return v, err
	})
	if err != nil {
		return nil, err
	}
	sponsors, others := []renewal{}, []renewal{}
	for _, v := range all {
		if v.earlier {
			sponsors = append(sponsors, v)
		} else {
			others = append(others, v)
		}
	}
	out["from"], out["sponsors"], out["others"] = from, sponsors, others
	return out, nil
}
