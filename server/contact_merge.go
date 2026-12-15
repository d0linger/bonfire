package main

import (
	"context"
	"encoding/json"
	"net/http"

	"github.com/jackc/pgx/v5"
)

// contactUse is one booking that names a contact, with what an edit of it needs.
type contactUse struct {
	Event, EventName, YearName, ID, Kind string
	Revision                             int64
	Closed                               bool
	Data                                 json.RawMessage
}

// contactUsage lists the current bookings of every workspace that name a
// contact, for merging a duplicate into the contact kept. Only accounts that
// keep the books, who see every workspace, may ask. The merge itself edits
// each booking through the usual save, so a closed period, a closed fiscal
// year or an issued original refuses it there, and that booking stays with
// the archived duplicate.

// inClosedPeriod: a booking e of workspace ev dated in an accounting period
// that is closed, which protectedPeriod keeps as it is.
const inClosedPeriod = `EXISTS(SELECT FROM period_closures p WHERE p.reopened_at IS NULL AND (p.fiscal_year IS NULL OR p.fiscal_year=ev.fiscal_year)
	AND CASE WHEN e.data->>'Date' ~ '^\d{4}-\d{2}-\d{2}$' THEN (e.data->>'Date')::date END BETWEEN p.starts AND p.ends)`

func (a *app) contactUsage(ctx context.Context, w http.ResponseWriter, r *http.Request) (any, error) {
	_, role, err := a.auth(ctx, r)
	if err != nil {
		return nil, err
	}
	if !keepsBooks(role) {
		return nil, problem{http.StatusForbidden, "Only accounts that keep the books can merge contacts."}
	}
	contact := r.URL.Query().Get("contact")
	if !idPattern.MatchString(contact) {
		return nil, fail("Select a contact.")
	}
	tx, err := a.db.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	var known bool
	if err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT FROM directory WHERE id=$1)", contact).Scan(&known); err != nil {
		return nil, err
	}
	if !known {
		return nil, problem{http.StatusNotFound, "This contact is no longer available."}
	}
	rows, err := tx.Query(ctx, `SELECT e.event::text,ev.name,coalesce(y.name,''),e.id,e.kind,e.revision,
			-- A booking in a closed accounting period stays as well, as protectedPeriod decides.
			ev.closed OR coalesce(y.closed,false) OR `+inClosedPeriod+`,e.data
		FROM entries e JOIN events ev ON ev.id=e.event LEFT JOIN fiscal_years y ON y.id=ev.fiscal_year
		WHERE e.data->>'Contact'=$1 AND NOT coalesce((e.data->>'Retired')::boolean,false)
			AND e.kind NOT IN ('original','attachment','attachment-file')
		ORDER BY y.starts NULLS FIRST,ev.starts,ev.name,e.event,e.id`, contact)
	if err != nil {
		return nil, err
	}
	uses, err := pgx.CollectRows(rows, pgx.RowToStructByPos[contactUse])
	if err != nil {
		return nil, err
	}
	// Donations moved to a contact without the donor's details would no
	// longer be reported. The browser may not see the dates of birth, so the
	// server tells, without naming them.
	lacking := false
	if keep := r.URL.Query().Get("keep"); idPattern.MatchString(keep) {
		// Complete as the report reads it: names, and a valid date of birth.
		// A name of no-break spaces only is blank to the report as well.
		named := func(field string) string {
			return "regexp_replace(coalesce(data->'Fields'->>'" + field + "',''),'^[[:space:]\u00a0\u2000-\u200a\u3000]+','')<>''"
		}
		complete := func(c string) string {
			return "(SELECT " + named("given") + " AND " + named("family") +
				" AND coalesce(data->'Fields'->>'birth','') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'" +
				" AND pg_input_is_valid(data->'Fields'->>'birth','date') FROM directory WHERE id=" + c + ")"
		}
		// Only donations that move and are reported count: a closed workspace
		// or year keeps its own, and an anonymous one is never reported.
		movable := "EXISTS(SELECT FROM entries e JOIN events ev ON ev.id=e.event LEFT JOIN fiscal_years y ON y.id=ev.fiscal_year" +
			" WHERE e.kind='donation' AND e.data->>'Contact'=$1 AND NOT coalesce((e.data->>'Retired')::boolean,false)" +
			" AND NOT (ev.closed OR coalesce(y.closed,false) OR " + inClosedPeriod + ")" +
			" AND coalesce(e.data->>'Status','')<>'Anonym' AND (e.data->>'Amount')::bigint>0" +
			// One the duplicate's own date of birth leaves out already does not count.
			" AND e.data->>'Date'>=coalesce((SELECT data->'Fields'->>'birth' FROM directory WHERE id=$1),'')"
		// A date of birth after one of them leaves it out as well.
		later := movable + " AND e.data->>'Date'<(SELECT data->'Fields'->>'birth' FROM directory WHERE id=$2))"
		if err = tx.QueryRow(ctx, "SELECT coalesce("+complete("$1")+",false) AND "+movable+") AND (NOT coalesce("+complete("$2")+",false) OR "+later+")", contact, keep).Scan(&lacking); err != nil {
			return nil, err
		}
	}
	return map[string]any{"bookings": uses, "keepLacksDonorDetails": lacking}, nil
}

// keepIdentifier gives the contact kept in a merge the duplicate's tax
// identifier when it has none, so the donor keeps the reference number the tax
// office knows. Only a duplicate of the same person moves it: both must hold
// the date of birth the identifier was looked up for. Neither contact shows
// the identifier here, and it is never sent; only accounts that keep the
// books merge contacts.
func (a *app) keepIdentifier(ctx context.Context, w http.ResponseWriter, r *http.Request) (any, error) {
	var in struct{ From, To string }
	if err := read(r, &in); err != nil {
		return nil, err
	}
	if !idPattern.MatchString(in.From) || !idPattern.MatchString(in.To) || in.From == in.To {
		return nil, fail("Select a contact.")
	}
	tx, err := a.db.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	name, role, err := a.authenticate(ctx, tx, r)
	if err != nil {
		return nil, err
	}
	if !keepsBooks(role) {
		return nil, problem{http.StatusForbidden, "Only accounts that keep the books can merge contacts."}
	}
	if err = setAuditActor(ctx, tx, name); err != nil {
		return nil, err
	}
	// Both contacts stay as read until this request ends, so a save between
	// the two statements cannot rename one and get an identifier back; and
	// an identifier only goes to a contact with the same name and birth.
	if _, err = tx.Exec(ctx, "SELECT 1 FROM directory WHERE id IN ($1,$2) ORDER BY id FOR UPDATE", in.From, in.To); err != nil {
		return nil, err
	}
	samePerson := namesMatch("k.data->'Fields'->>'given'", "d.data->'Fields'->>'given'") + " AND " +
		namesMatch("k.data->'Fields'->>'family'", "d.data->'Fields'->>'family'")
	tag, err := tx.Exec(ctx, `UPDATE directory k SET revision=k.revision+1,
		data=jsonb_set(k.data,'{Fields}',coalesce(k.data->'Fields','{}'::jsonb)||jsonb_build_object('vbpk',d.data->'Fields'->>'vbpk'))
		FROM directory d WHERE k.id=$2 AND d.id=$1 AND coalesce(k.data->'Fields'->>'vbpk','')='' AND coalesce(d.data->'Fields'->>'vbpk','')<>''
		AND coalesce(k.data->'Fields'->>'birth','')<>'' AND k.data->'Fields'->>'birth'=d.data->'Fields'->>'birth' AND `+samePerson, in.From, in.To)
	if err != nil {
		return nil, err
	}
	moved := tag.RowsAffected() == 1
	if moved {
		if _, err = tx.Exec(ctx, "INSERT INTO audit(username,action,subject) VALUES($1,$2,$3)", name, "Spender-Kennzeichen übernommen", in.To); err != nil {
			return nil, err
		}
	}
	// The register answers each lookup with another encrypted value, so two
	// lookups of one person differ. The duplicate keeps bookings that can no
	// longer change; it takes the kept contact's identifier, so the year's
	// files total both under one donor.
	tag, err = tx.Exec(ctx, `UPDATE directory d SET revision=d.revision+1,
		data=jsonb_set(d.data,'{Fields}',coalesce(d.data->'Fields','{}'::jsonb)||jsonb_build_object('vbpk',k.data->'Fields'->>'vbpk'))
		FROM directory k WHERE d.id=$1 AND k.id=$2 AND coalesce(k.data->'Fields'->>'vbpk','')<>'' AND coalesce(d.data->'Fields'->>'vbpk','')<>k.data->'Fields'->>'vbpk'
		AND coalesce(k.data->'Fields'->>'birth','')<>'' AND k.data->'Fields'->>'birth'=d.data->'Fields'->>'birth' AND `+samePerson, in.From, in.To)
	if err != nil {
		return nil, err
	}
	if tag.RowsAffected() == 1 {
		if _, err = tx.Exec(ctx, "INSERT INTO audit(username,action,subject) VALUES($1,$2,$3)", name, "Spender-Kennzeichen übernommen", in.From); err != nil {
			return nil, err
		}
	}
	return map[string]bool{"moved": moved}, tx.Commit(ctx)
}
