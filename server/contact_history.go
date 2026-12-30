package main

import (
	"context"
	"encoding/json"
	"net/http"

	"github.com/jackc/pgx/v5"
)

// The kinds of booking that name a contact: what a sponsor pledged and paid,
// what a donor gave, what a supplier billed, and what else was paid or received.
var contactKinds = []string{"sponsorship", "payment", "donation", "bill", "expense", "income", "outlay"}

// contactSpace is a workspace with its bookings that name a contact.
type contactSpace struct {
	ID, Name        string
	General, Closed bool
	// Year is "" for a workspace outside the fiscal years.
	Year, YearName string
	Entries        []contactEntry
}

type contactEntry struct {
	ID, Kind string
	// Event: the event a cashbook's booking is assigned to.
	Event string `json:",omitempty"`
	// Donor: the contact is the donor assigned to the donation later; the
	// donation itself names none.
	Donor bool `json:",omitempty"`
	Data  json.RawMessage
}

// contactHistory gives the bookings of the contacts from all years and events
// for the contacts page, which sorts them by contact and works out what is
// open as every other page does.
//   - A booking names its contact, or a name as typed that is a contact's. One
//     that settles a sponsorship, an invoice or a personal advance need not
//     name anyone: it comes along with what it settles. So do the originals
//     issued for any of them.
//   - Admin and Write accounts get every workspace, a Read account those
//     granted to it, as the list of events has them.
//   - Of each booking only the fields the page shows are given: no notes, no
//     files, no bank details and nothing an original says.
//   - The donor assigned to a donation of a closed workspace is reporting
//     data, named with donor access only, as in privacy.go.
func (a *app) contactHistory(ctx context.Context, w http.ResponseWriter, r *http.Request) (any, error) {
	user, role, err := a.auth(ctx, r)
	if err != nil {
		return nil, err
	}
	donor := r.Header.Get("X-Bonfire-Donor") == "true"
	if donor && !keepsBooks(role) {
		return nil, problem{http.StatusForbidden, "Write access is required for reporting data."}
	}
	tx, err := a.db.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	rows, err := tx.Query(ctx, searchOpen+`,
		found AS MATERIALIZED (SELECT event,id,kind,contact FROM (SELECT e.event,e.id,e.kind,
				CASE WHEN $4 AND e.kind='donation' THEN `+donationContact+` ELSE coalesce(e.data->>'Contact','') END AS contact,
				`+comparedWords("coalesce(nullif(e.data->'Fields'->>'issuer',''),e.data->'Fields'->>'payer')")+` AS typed
				FROM entries e JOIN open w ON w.id=e.event
				WHERE e.kind=ANY($3) AND NOT coalesce((e.data->>'Retired')::boolean,false) AND coalesce(e.data->>'Status','')<>'Anonym') bookings
			WHERE contact<>'' OR typed<>'' AND typed IN (SELECT `+comparedWords("data->>'Label'")+` FROM directory)),
		settling AS MATERIALIZED (SELECT e.event,e.id FROM entries e JOIN open w ON w.id=e.event
			WHERE e.kind='payment' AND (e.event,e.data->>'Reference') IN (SELECT event,id FROM found WHERE kind='sponsorship')
			OR e.kind='expense' AND (e.event,e.data->'Fields'->>'bill') IN (SELECT event,id FROM found WHERE kind='bill')
			OR e.kind='reimbursement' AND EXISTS(SELECT FROM jsonb_object_keys(CASE WHEN jsonb_typeof(e.data->'Allocations')='object' THEN e.data->'Allocations'
				ELSE jsonb_build_object(coalesce(e.data->>'Reference',''),0) END) advance
				WHERE (e.event,advance) IN (SELECT event,id FROM found WHERE kind='outlay'))),
		listed AS MATERIALIZED (SELECT event,id FROM found UNION SELECT event,id FROM settling)
		SELECT w.id::text,w.name,w.general_ledger,w.closed,w.year,w.year_name,e.id,e.kind,coalesce(x.name,''),coalesce(f.contact<>coalesce(e.data->>'Contact',''),false),
			jsonb_strip_nulls(jsonb_build_object('Label',e.data->'Label','Date',e.data->'Date','Amount',e.data->'Amount','Status',e.data->'Status',
				'Contact',nullif(coalesce(f.contact,e.data->>'Contact'),''),'Reference',e.data->'Reference','Allocations',e.data->'Allocations','Number',e.data->'Number',
				'Fields',jsonb_build_object('pledge',e.data->'Fields'->'pledge','settlement',e.data->'Fields'->'settlement','event',e.data->'Fields'->'event','due',e.data->'Fields'->'due',
					'bill',e.data->'Fields'->'bill','issuer',e.data->'Fields'->'issuer','payer',e.data->'Fields'->'payer','claimType',e.data->'Fields'->'claimType',
					'series',e.data->'Fields'->'series','previous',e.data->'Fields'->'previous','round',e.data->'Fields'->'round')))
		FROM entries e JOIN open w ON w.id=e.event LEFT JOIN found f ON f.event=e.event AND f.id=e.id
		-- An event is named only to those who may open it.
		LEFT JOIN event_bookings b ON b.ledger=e.event AND b.entry=e.id LEFT JOIN open x ON x.id=b.event
		WHERE (e.event,e.id) IN (SELECT event,id FROM listed)
			OR e.kind='original' AND (e.event,e.data->>'Reference') IN (SELECT event,id FROM listed)
		ORDER BY w.starts DESC,w.general_ledger DESC,w.name,w.id,e.data->>'Date',e.id`,
		pgx.QueryExecModeExec, role, user, contactKinds, donor)
	if err != nil {
		return nil, err
	}
	spaces := []contactSpace{}
	var space contactSpace
	var entry contactEntry
	if _, err = pgx.ForEachRow(rows, []any{&space.ID, &space.Name, &space.General, &space.Closed, &space.Year, &space.YearName,
		&entry.ID, &entry.Kind, &entry.Event, &entry.Donor, &entry.Data}, func() error {
		if n := len(spaces); n == 0 || spaces[n-1].ID != space.ID {
			spaces = append(spaces, space)
		}
		last := &spaces[len(spaces)-1]
		last.Entries = append(last.Entries, entry)
		entry.Data = nil
		return nil
	}); err != nil {
		return nil, err
	}
	return map[string]any{"spaces": spaces}, nil
}
