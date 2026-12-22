package main

import (
	"context"
	"errors"
	"maps"

	"github.com/jackc/pgx/v5"
)

type yearCarryLine struct {
	Source, Name, Year, End, Stamp, Period, Account, Label string
	Amount                                                 int64
}

// yearCarryLines gives the balances the preceding fiscal year's closings hold
// for a workspace, or those of the one source that openings of it are linked to,
// whatever its year.
// Both closure types contain frozen entry snapshots. A fiscal closure can
// include several workspaces, so retain only the source workspace's counts.
func yearCarryLines(ctx context.Context, tx pgx.Tx, target, source string) ([]yearCarryLine, error) {
	rows, err := tx.Query(ctx, `WITH destination AS (
		SELECT e.general_ledger,y.starts FROM events e JOIN fiscal_years y ON y.id=e.fiscal_year WHERE e.id=$1
	), previous_year AS (
		SELECT y.* FROM fiscal_years y,destination d WHERE CASE WHEN $2='' THEN y.ends<d.starts
			ELSE y.id=(SELECT fiscal_year FROM events WHERE id::text=$2) END ORDER BY y.ends DESC LIMIT 1
	)
	SELECT e.id::text,e.name,y.name,e.ends::text,coalesce(c.version::text,p.id::text),
		CASE WHEN c.version IS NULL THEN p.id::text ELSE '' END,
		a.account,coalesce(ac.data->>'Label',nullif(a.account,''),'Gesamtbestand'),sum(a.amount)::bigint
	FROM previous_year y JOIN events e ON e.fiscal_year=y.id
	JOIN destination d ON d.general_ledger=e.general_ledger
	LEFT JOIN LATERAL (SELECT version,snapshot,account_mode FROM event_closures WHERE event=e.id AND e.closed ORDER BY version DESC LIMIT 1) c ON true
	LEFT JOIN period_closures p ON c.version IS NULL AND p.fiscal_year=y.id AND p.starts=y.starts AND p.ends=y.ends AND p.reopened_at IS NULL
	CROSS JOIN LATERAL (
		-- Of several balances observed on an account the last one stands (balanceSpan).
		SELECT account,amount FROM (SELECT o.account,(j->'Data'->>'Amount')::bigint AS amount,
				rank() OVER (PARTITION BY o.account ORDER BY j->'Data'->>'Date' DESC) AS place
			FROM jsonb_array_elements(coalesce(c.snapshot,p.snapshot)) j CROSS JOIN LATERAL (SELECT
				CASE WHEN coalesce(c.account_mode,p.account_mode) THEN coalesce(j->'Data'->>'Account','') ELSE '' END AS account) o
			WHERE j->>'Kind'='actual' AND j->'Data'->>'Amount' IS NOT NULL AND (c.version IS NOT NULL OR EXISTS(
				SELECT FROM devices WHERE id=(j->>'Device')::uuid AND event=e.id))) observed WHERE place=1
	) a
	LEFT JOIN entries ac ON ac.event=e.id AND ac.id=a.account AND ac.kind IN ('wallet','account')
	WHERE $2='' OR e.id::text=$2 AND EXISTS(SELECT FROM entries WHERE event=$1 AND kind='opening' AND data->'Fields'->>'yearSource'=$2)
	GROUP BY e.id,e.name,e.ends,y.name,c.version,p.id,a.account,ac.data->>'Label' ORDER BY e.name,e.id,a.account`, target, source)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[yearCarryLine])
}

func carryYear(ctx context.Context, tx pgx.Tx, d device, source, stamp string, accounts map[string]string, documented []string) (any, error) {
	if !d.Online || !keepsBooks(d.Role) || d.Closed {
		return nil, problem{403, "Write access and an open workspace are required to carry data forward."}
	}
	// Without a closing to carry from it lists what can be carried or, for the
	// form of an opening linked to a source, what that one holds now.
	if stamp == "" {
		return yearCarryLines(ctx, tx, d.Event, source)
	}
	lines, err := yearCarryLines(ctx, tx, d.Event, "")
	if err != nil {
		return nil, err
	}
	if !d.Accounts && len(accounts) > 0 {
		return nil, fail("The account assignment has changed. Reopen the workspace.")
	}
	var origin yearCarryLine
	totals := make(map[string]int64)
	for _, l := range lines {
		if l.Source != source || l.Stamp != stamp {
			continue
		}
		origin = l
		to := ""
		if d.Accounts {
			to = accounts[l.Account]
			if to == "" {
				return nil, fail("Select a destination account for each prior-year balance.")
			}
		}
		totals[to] += l.Amount
	}
	if len(totals) == 0 {
		return nil, fail("The selected prior-year closing is no longer available.")
	}
	var start string
	if err = tx.QueryRow(ctx, "SELECT starts::text FROM events WHERE id=$1", d.Event).Scan(&start); err != nil {
		return nil, err
	}
	// A carry out of a period closing takes only its own workspace's balance
	// (see prior), so it uses up this source for that workspace alone, or for
	// the general cashbooks that follow each other.
	var used bool
	err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT FROM entries j JOIN events e ON e.id=j.event JOIN events src ON src.id=$1::text::uuid
		WHERE j.kind='opening' AND ((j.data->'Fields'->>'yearSource'=$1 AND j.event<>$2)
		OR (e.id=src.id OR e.general_ledger AND src.general_ledger) AND (($3<>'' AND j.data->'Fields'->>'previous'=$3)
			OR EXISTS (SELECT FROM period_closures p JOIN fiscal_years y ON y.id=src.fiscal_year
				WHERE p.id::text=j.data->'Fields'->>'previous' AND p.fiscal_year=y.id AND p.starts=y.starts AND p.ends=y.ends))))`, source, d.Event, origin.Period).Scan(&used)
	if err != nil {
		return nil, err
	}
	if used {
		return nil, fail("This prior-year balance has already been carried forward.")
	}
	var end string
	if err = tx.QueryRow(ctx, "SELECT y.ends::text FROM events e JOIN fiscal_years y ON y.id=e.fiscal_year WHERE e.id=$1", source).Scan(&end); err != nil {
		return nil, err
	}
	if err = combinedCarry(ctx, tx, end); err != nil {
		return nil, err
	}
	existing, err := tx.Query(ctx, "SELECT id,kind,device::text,revision,data FROM entries WHERE event=$1 AND kind='opening'", d.Event)
	if err != nil {
		return nil, err
	}
	openings, err := pgx.CollectRows(existing, pgx.RowToStructByPos[row])
	if err != nil {
		return nil, err
	}
	for _, r := range openings {
		n, ok := totals[r.Data.Account]
		if !ok || r.Data.Fields["yearSource"] != source || r.Data.Fields["yearStamp"] != stamp || r.Data.Amount == nil || *r.Data.Amount != n {
			return nil, fail("An opening balance already exists. Review the existing entries first.")
		}
		delete(totals, r.Data.Account)
	}
	for account, amount := range totals {
		v := data{
			Date: start, Label: "Prior-year opening balance · " + origin.Year, Amount: &amount, Account: account,
			Note:   origin.Name + " · " + origin.End,
			Fields: map[string]string{"yearSource": source, "yearStamp": stamp, "yearPeriod": origin.Period},
		}
		if err = accept(ctx, tx, &d, op{yearCarry: true, ID: uuid(), Target: countKey("opening", start, account), Kind: "opening", Data: v}); err != nil {
			return nil, err
		}
	}
	if len(totals) > 0 {
		if _, err = tx.Exec(ctx, "UPDATE devices SET last_seq=$1,last_seen=now() WHERE id=$2", d.Last, d.ID); err != nil {
			return nil, err
		}
	}
	if err = carryDocumentedOpenings(ctx, tx, d, documented); err != nil {
		return nil, err
	}
	return true, tx.Commit(ctx)
}

// yearLink names the fields that link an opening to the prior year. Only the
// confirmed carry writes them.
var yearLink = []string{"yearSource", "yearStamp", "yearPeriod"}

// unlinkClosing is the field with which an edit ends the link of an opening to
// the closing it was carried from, of the prior year or of a period.
const unlinkClosing = "unlinkClosing"

// keptYearSource gives the fields an edited opening balance is saved with. One
// carried from the prior year stays linked to that closing, whatever its
// amount, until the edit ends the link or names a period closing instead. An
// edit always gives a reason, so it counts as a review against the closing in
// force. Whether the amounts are right is up to matchesPriorYear.
func keptYearSource(ctx context.Context, tx pgx.Tx, d device, o op) (map[string]string, error) {
	var stored data
	if err := tx.QueryRow(ctx, "SELECT data FROM entries WHERE event=$1 AND id=$2", d.Event, o.Target).Scan(&stored); err != nil {
		return nil, err
	}
	// The link goes into the entry only, never into the record of the
	// operation that shares this map.
	fields := maps.Clone(o.Data.Fields)
	delete(fields, unlinkClosing)
	source := stored.Fields["yearSource"]
	if source == "" || o.Data.Fields[unlinkClosing] != "" || fields["previous"] != "" {
		return fields, nil
	}
	lines, err := yearCarryLines(ctx, tx, d.Event, source)
	if err != nil {
		return nil, err
	}
	if fields == nil {
		fields = map[string]string{}
	}
	for _, name := range yearLink {
		fields[name] = stored.Fields[name]
	}
	if len(lines) > 0 {
		fields["yearStamp"], fields["yearPeriod"] = lines[0].Stamp, lines[0].Period
	}
	return fields, nil
}

// matchesPriorYear tells whether the openings a workspace carried from a
// prior-year workspace add up to what the closing in force holds there. The
// accounts were assigned by hand, so only the total can be compared.
func matchesPriorYear(ctx context.Context, tx pgx.Tx, event, source string) (bool, error) {
	lines, err := yearCarryLines(ctx, tx, event, source)
	if err != nil || len(lines) == 0 {
		return false, err
	}
	var difference int64
	if err = tx.QueryRow(ctx, `SELECT coalesce(sum((data->>'Amount')::bigint),0)::bigint FROM entries
		WHERE event=$1 AND kind='opening' AND data->'Fields'->>'yearSource'=$2`, event, source).Scan(&difference); err != nil {
		return false, err
	}
	for _, l := range lines {
		difference -= l.Amount
	}
	return difference == 0, nil
}

// carryDocumentedOpenings completes the carry of a general cashbook kept in total mode: each
// documented account it uses takes its confirmed closing balance of the preceding, closed fiscal
// year as its opening, in the same step as the cashbook's total. An account that already has an
// opening keeps it, and one without a confirmed closing balance stays open.
//
// The carry dialog lists the accounts it fills, and listed names them. The step fills an account
// only if it was listed and refuses if a listed account no longer gets this opening, so that a
// change since the dialog opened needs a fresh look. A listed account whose opening already came
// from the closing, as after a repeated request, counts as filled.
func carryDocumentedOpenings(ctx context.Context, tx pgx.Tx, d device, listed []string) error {
	var fill []yearCount
	pending := make(map[string]bool, len(listed))
	for _, id := range listed {
		pending[id] = true
	}
	if !d.Accounts {
		rows, err := tx.Query(ctx, `SELECT DISTINCT e.fiscal_year::text,l.account::text,coalesce(c.revision,0),
				c.opening IS NULL,coalesce(c.opening_source_year IS NOT NULL,false)
			FROM events e JOIN fire_account_links l ON l.event=e.id
			LEFT JOIN fire_year_counts c ON c.year=e.fiscal_year AND c.account=l.account
			WHERE e.id=$1 AND e.general_ledger ORDER BY 2`, d.Event)
		if err != nil {
			return err
		}
		type candidate struct {
			yearCount
			open, carried bool
		}
		found, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (candidate, error) {
			var c candidate
			err := row.Scan(&c.Year, &c.Account, &c.Revision, &c.open, &c.carried)
			return c, err
		})
		if err != nil {
			return err
		}
		for _, c := range found {
			if !c.open {
				if c.carried {
					delete(pending, c.Account)
				}
				continue
			}
			err = c.carry(ctx, tx)
			if errors.Is(err, pgx.ErrNoRows) {
				continue
			}
			if err != nil {
				return err
			}
			if !pending[c.Account] {
				return fail("The documented accounts have changed. Open the carry again and review them.")
			}
			delete(pending, c.Account)
			fill = append(fill, c.yearCount)
		}
	}
	if len(pending) > 0 {
		return fail("The documented accounts have changed. Open the carry again and review them.")
	}
	for _, count := range fill {
		err := count.save(ctx, tx)
		if err == nil {
			err = audit(ctx, tx, d.Event, d.User, "Jahreskontenstand erfasst", count.subject())
		}
		if err != nil {
			return err
		}
	}
	return nil
}
