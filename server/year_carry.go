package main

import (
	"context"
	"encoding/json"
	"errors"
	"maps"
	"slices"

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
	totals, from := make(map[string]int64), make(map[string][]string)
	for _, l := range lines {
		if l.Source != source || l.Stamp != stamp {
			continue
		}
		origin = l
		to := ""
		if !d.Accounts {
			from[to] = []string{}
		} else {
			to = accounts[l.Account]
			if to == "" {
				return nil, fail("Select a destination account for each prior-year balance.")
			}
			from[to] = append(from[to], l.Account)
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
		accounts, err := json.Marshal(from[account])
		if err != nil {
			return nil, err
		}
		v := data{
			Date: start, Label: "Prior-year opening balance · " + origin.Year, Amount: &amount, Account: account,
			Note:   origin.Name + " · " + origin.End,
			Fields: map[string]string{"yearSource": source, "yearStamp": stamp, "yearPeriod": origin.Period, "yearAccounts": string(accounts)},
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

// keptYearSource gives the fields an edited opening balance is saved with. One
// carried from the prior year stays linked to that closing, which the edit
// cannot name itself, so that a later change there is still noticed:
//   - An unchanged amount keeps the link as it is, while the closing holds
//     anything for the opening.
//   - An amount the prior year's current closing holds renews the link, which
//     is how an opening is reviewed after that closing was replaced.
//   - Another amount is entered by hand and ends the link, unless the prior
//     year is open: then its next closing decides.
//
// What the closing holds for an opening is the balance of the accounts it was
// carried from (see carriedBalance).
func keptYearSource(ctx context.Context, tx pgx.Tx, d device, o op) (map[string]string, error) {
	var stored data
	var others int64
	err := tx.QueryRow(ctx, `SELECT j.data,(SELECT coalesce(sum((k.data->>'Amount')::bigint),0)::bigint FROM entries k
			WHERE k.event=j.event AND k.id<>j.id AND k.kind='opening' AND k.data->'Fields'->>'yearSource'=j.data->'Fields'->>'yearSource')
		FROM entries j WHERE j.event=$1 AND j.id=$2`, d.Event, o.Target).Scan(&stored, &others)
	if err != nil {
		return nil, err
	}
	source := stored.Fields["yearSource"]
	// An opening that names a period closing has chosen a new source.
	if source == "" || o.Data.Amount == nil || o.Data.Fields["previous"] != "" {
		return o.Data.Fields, nil
	}
	lines, err := yearCarryLines(ctx, tx, d.Event)
	if err != nil {
		return nil, err
	}
	lines = slices.DeleteFunc(lines, func(l yearCarryLine) bool { return l.Source != source })
	held, known, err := carriedBalance(lines, stored.Fields["yearAccounts"], others)
	if err != nil {
		return nil, err
	}
	matches := known && held == *o.Data.Amount
	keeps := len(lines) == 0 || matches || known && stored.Amount != nil && *stored.Amount == *o.Data.Amount
	// Openings carried before their accounts were recorded are corrected one by
	// one: until the last fits, each amount is known as a balance of the closing
	// and stays linked, but without the version it would count as reviewed for.
	pending := !keeps && stored.Fields["yearAccounts"] == "" &&
		slices.ContainsFunc(lines, func(l yearCarryLine) bool { return l.Amount == *o.Data.Amount })
	if !keeps && !pending {
		return o.Data.Fields, nil
	}
	// The link goes into the entry only, never into the record of the
	// operation that shares this map.
	fields := maps.Clone(o.Data.Fields)
	if fields == nil {
		fields = map[string]string{}
	}
	for _, name := range yearLink {
		if value, ok := stored.Fields[name]; ok {
			fields[name] = value
		}
	}
	if matches {
		fields["yearStamp"], fields["yearPeriod"] = lines[0].Stamp, lines[0].Period
	} else if pending {
		fields["yearStamp"] = ""
	}
	return fields, nil
}

// yearLink names the fields that link an opening to the prior year. Only the
// confirmed carry writes them.
var yearLink = []string{"yearSource", "yearStamp", "yearPeriod", "yearAccounts"}

// carriedBalance is what a closing, given by its lines, holds for an opening
// carried from the named accounts, and whether it holds any of them. An opening
// without account assignment names none and stands for the whole closing. So
// does one carried from a closing without account assignment, which is one
// balance under no account, also when a later one names accounts. An opening carried before the accounts were recorded is what
// the other openings carried from the closing leave of its total.
func carriedBalance(lines []yearCarryLine, recorded string, others int64) (int64, bool, error) {
	var total, held int64
	var accounts []string
	if recorded != "" {
		if err := json.Unmarshal([]byte(recorded), &accounts); err != nil {
			return 0, false, err
		}
	}
	known := false
	for _, l := range lines {
		total += l.Amount
		if slices.Contains(accounts, l.Account) {
			held, known = held+l.Amount, true
		}
	}
	switch {
	case known:
		return held, true, nil
	case recorded == "":
		return total - others, len(lines) > 0, nil
	case len(accounts) == 0, slices.Equal(accounts, []string{""}):
		return total, len(lines) > 0, nil
	}
	return 0, false, nil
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
