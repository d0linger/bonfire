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
			ev.closed OR coalesce(y.closed,false),e.data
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
	return map[string]any{"bookings": uses}, nil
}
