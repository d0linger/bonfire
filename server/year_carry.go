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

// Both closure types contain frozen entry snapshots. A fiscal closure can
// include several workspaces, so retain only the source workspace's counts.
func yearCarryLines(ctx context.Context, tx pgx.Tx, target string) ([]yearCarryLine, error) {
	rows, err := tx.Query(ctx, `WITH destination AS (
		SELECT e.general_ledger,y.starts FROM events e JOIN fiscal_years y ON y.id=e.fiscal_year WHERE e.id=$1
	), previous_year AS (
		SELECT y.* FROM fiscal_years y,destination d WHERE y.ends<d.starts ORDER BY y.ends DESC LIMIT 1
	)
	SELECT e.id::text,e.name,y.name,e.ends::text,coalesce(c.version::text,p.id::text),
		CASE WHEN c.version IS NULL THEN p.id::text ELSE '' END,
		a.account,coalesce(ac.data->>'Label',nullif(a.account,''),'Gesamtbestand'),sum(a.amount)::bigint
	FROM previous_year y JOIN events e ON e.fiscal_year=y.id
	JOIN destination d ON d.general_ledger=e.general_ledger
	LEFT JOIN LATERAL (SELECT version,snapshot,account_mode FROM event_closures WHERE event=e.id AND e.closed ORDER BY version DESC LIMIT 1) c ON true
	LEFT JOIN period_closures p ON c.version IS NULL AND p.fiscal_year=y.id AND p.starts=y.starts AND p.ends=y.ends AND p.reopened_at IS NULL
	CROSS JOIN LATERAL (
		SELECT CASE WHEN coalesce(c.account_mode,p.account_mode) THEN coalesce(j->'Data'->>'Account','') ELSE '' END AS account,
			(j->'Data'->>'Amount')::bigint AS amount
		FROM jsonb_array_elements(coalesce(c.snapshot,p.snapshot)) j
		WHERE j->>'Kind'='actual' AND (c.version IS NOT NULL OR EXISTS(
			SELECT FROM devices WHERE id=(j->>'Device')::uuid AND event=e.id))
	) a
	LEFT JOIN entries ac ON ac.event=e.id AND ac.id=a.account AND ac.kind IN ('wallet','account')
	GROUP BY e.id,e.name,e.ends,y.name,c.version,p.id,a.account,ac.data->>'Label' ORDER BY e.name,e.id,a.account`, target)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[yearCarryLine])
}

func carryYear(ctx context.Context, tx pgx.Tx, d device, source, stamp string, accounts map[string]string, documented []string) (any, error) {
	if !d.Online || !keepsBooks(d.Role) || d.Closed {
		return nil, problem{403, "Write access and an open workspace are required to carry data forward."}
	}
	lines, err := yearCarryLines(ctx, tx, d.Event)
	if err != nil {
		return nil, err
	}
	if source == "" {
		return lines, nil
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
	var closure string
	err = tx.QueryRow(ctx, `SELECT coalesce(max(p.id::text),'') FROM events src JOIN fiscal_years y ON y.id=src.fiscal_year
		JOIN period_closures p ON p.fiscal_year=y.id AND p.starts=y.starts AND p.ends=y.ends AND p.reopened_at IS NULL WHERE src.id=$1`, source).Scan(&closure)
	if err != nil {
		return nil, err
	}
	if closure != "" {
		if err = combinedCarry(ctx, tx, closure); err != nil {
			return nil, err
		}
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

// keptYearSource gives the fields an edited opening balance is saved with. One
// carried from the prior year stays linked to that closing, which the edit
// cannot name itself, so that a later change there is still noticed:
//   - The total of the closing in force renews the link, and for an opening of
//     an account also the balance of one of the closing's accounts. Zero does
//     not: it is how an opening carried from the wrong workspace is emptied.
//   - An unchanged amount keeps the link as it is. For an opening of an account
//     nothing says which balances it took over, so that the correction, which
//     always gives a reason, counts as its review and renews the link.
//   - Another amount is entered by hand. It ends the link, and the source can
//     be carried to where it belongs. Only an opening for the whole closing
//     stays linked while the prior year is open: the next total decides.
//
// An opening is one of an account if it names an account of its workspace;
// without account assignment the field also takes free text.
func keptYearSource(ctx context.Context, tx pgx.Tx, d device, o op) (map[string]string, error) {
	var stored data
	if err := tx.QueryRow(ctx, "SELECT data FROM entries WHERE event=$1 AND id=$2", d.Event, o.Target).Scan(&stored); err != nil {
		return nil, err
	}
	source := stored.Fields["yearSource"]
	// An opening that names a period closing has chosen a new source.
	if source == "" || o.Data.Amount == nil || o.Data.Fields["previous"] != "" {
		return o.Data.Fields, nil
	}
	var open, ofAccount bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT FROM events e WHERE e.id=$1 AND NOT e.closed AND NOT EXISTS(
		SELECT FROM period_closures p JOIN fiscal_years y ON y.id=p.fiscal_year AND p.starts=y.starts AND p.ends=y.ends
		WHERE y.id=e.fiscal_year AND p.reopened_at IS NULL)),
		EXISTS(SELECT FROM entries WHERE event=$2 AND id=$3 AND kind IN ('account','wallet'))`,
		source, d.Event, o.Data.Account).Scan(&open, &ofAccount); err != nil {
		return nil, err
	}
	lines, err := yearCarryLines(ctx, tx, d.Event)
	if err != nil {
		return nil, err
	}
	unchanged := stored.Amount != nil && *stored.Amount == *o.Data.Amount
	reviewed := ofAccount && unchanged
	var current yearCarryLine
	var total int64
	for _, l := range lines {
		if l.Source == source {
			current = l
			total += l.Amount
			reviewed = reviewed || ofAccount && l.Amount != 0 && l.Amount == *o.Data.Amount
		}
	}
	held := current.Source != ""
	renewed := held && (reviewed || total == *o.Data.Amount)
	if !renewed && !unchanged && (!open || ofAccount) {
		return o.Data.Fields, nil
	}
	// A replaced closing that holds nothing to compare with ends the link.
	if !open && !held {
		var replaced problem
		err := validateCarry(ctx, tx, d.Event, []row{{Kind: "opening", Data: stored}})
		if errors.As(err, &replaced) {
			return o.Data.Fields, nil
		}
		if err != nil {
			return nil, err
		}
	}
	// The link goes into the entry only, never into the record of the
	// operation that shares this map.
	fields := maps.Clone(o.Data.Fields)
	if fields == nil {
		fields = map[string]string{}
	}
	for _, name := range yearLink {
		fields[name] = stored.Fields[name]
	}
	if renewed {
		fields["yearStamp"], fields["yearPeriod"] = current.Stamp, current.Period
	}
	return fields, nil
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
