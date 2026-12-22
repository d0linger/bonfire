package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
)

// Bookings of the general cashbook assigned to an event of the same fiscal
// year (migrations/053.sql). The event's result includes them; the cashbook
// keeps them with their amounts, so no balance and no cashbook result changes.

// Income and expenses that make up a result. Transfers, deposits, advances
// and their reimbursements move money without being one.
var assignableKinds = []string{"income", "donation", "payment", "refund", "expense", "fee"}

type eventBookingChange struct {
	Request, Ledger, Event, Reason string
	Entries                        []eventBookingTarget
}

type eventBookingTarget struct {
	ID                       string
	SourceRevision, Revision int64
}

// One cashbook booking as the assignment list shows it.
// Number is the booking's journal number: its place in the fiscal year's
// cashbook by date and posting order, as the reviewer's sheet numbers it.
type eventBooking struct {
	ID, Kind, Date, Label, Reference, Category, Event, EventName string
	Amount, SourceRevision, Revision, Number                     int64
}

// The general cashbook of an event's fiscal year, or the cashbook itself.
func assignmentLedger(ctx context.Context, tx pgx.Tx, workspace string) (ledger string, closed bool, err error) {
	err = tx.QueryRow(ctx, `SELECT g.id::text,y.closed FROM events e JOIN fiscal_years y ON y.id=e.fiscal_year
		JOIN events g ON g.fiscal_year=e.fiscal_year AND g.general_ledger WHERE e.id=$1`, workspace).Scan(&ledger, &closed)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", false, fail("Select a workspace of a fiscal year.")
	}
	return ledger, closed, err
}

// The cashbook bookings of a workspace's fiscal year that can be assigned,
// with the event each one belongs to. Only bookkeepers assign, so only they
// see the list.
func (a *app) eventBookings(ctx context.Context, w http.ResponseWriter, r *http.Request) (any, error) {
	_, role, err := a.auth(ctx, r)
	if err != nil {
		return nil, err
	}
	if !keepsBooks(role) {
		return nil, problem{403, "Write access is required."}
	}
	q := r.URL.Query()
	workspace := q.Get("event")
	if !idPattern.MatchString(workspace) {
		return nil, fail("Select a workspace.")
	}
	search := strings.TrimSpace(q.Get("search"))
	if chars(search) > 160 {
		return nil, fail("Use a shorter search.")
	}
	page := 0
	if value := q.Get("page"); value != "" {
		if page, err = strconv.Atoi(value); err != nil || page < 0 || page > 100000 {
			return nil, fail("Select a valid page.")
		}
	}
	// Only bookings that no event has yet.
	unassigned := q.Get("unassigned") == "1"
	tx, err := a.db.BeginTx(ctx, pgx.TxOptions{AccessMode: pgx.ReadOnly})
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	ledger, _, err := assignmentLedger(ctx, tx, workspace)
	if err != nil {
		return nil, err
	}
	// The journal numbers follow the reviewer's sheet: every entry with an
	// amount by date, posting order and identifier.
	rows, err := tx.Query(ctx, `WITH numbered AS (SELECT id,row_number() OVER (ORDER BY coalesce(data->>'Date',''),
			coalesce((data->>'PostingOrder')::numeric,0),id) AS number
		FROM settlement_entries WHERE event=$1 AND data->>'Amount' IS NOT NULL AND kind<>'wallet-link')
		SELECT j.id,j.kind,coalesce(j.data->>'Date',''),coalesce(j.data->>'Label',''),
		coalesce(nullif(j.data->>'Reference',''),j.data->'Fields'->>'receipt',''),coalesce(j.data->>'Category',''),
		coalesce(b.event::text,''),coalesce(e.name,''),(j.data->>'Amount')::bigint,j.revision,coalesce(h.revision,0),n.number
		FROM entries j
		JOIN numbered n ON n.id=j.id
		LEFT JOIN event_bookings b ON b.ledger=j.event AND b.entry=j.id
		LEFT JOIN events e ON e.id=b.event
		LEFT JOIN LATERAL (SELECT max(revision) AS revision FROM event_booking_revisions WHERE ledger=j.event AND entry=j.id) h ON true
		WHERE j.event=$1 AND j.kind=ANY($2) AND j.data->>'Amount' IS NOT NULL AND NOT ($5 AND b.event IS NOT NULL)
		-- A bare number finds that journal number or reference exactly, so 12
		-- does not also find 112 and every amount with a 12 in it.
		AND ($3='' OR CASE WHEN $3 ~ '^[0-9]+$' THEN n.number::text=$3
				OR j.data->>'Reference'=$3 OR j.data->'Fields'->>'receipt'=$3
			ELSE strpos(lower(concat_ws(' ',j.data->>'Label',j.data->>'Date',j.data->>'Reference',
				j.data->'Fields'->>'receipt',j.data->>'Category',e.name)),lower($3))>0 END)
		ORDER BY j.data->>'Date',j.id LIMIT 201 OFFSET $4`, ledger, assignableKinds, search, page*200, unassigned)
	if err != nil {
		return nil, err
	}
	list, err := pgx.CollectRows(rows, pgx.RowToStructByPos[eventBooking])
	if err != nil {
		return nil, err
	}
	more := len(list) > 200
	if more {
		list = list[:200]
	}
	return map[string]any{"ledger": ledger, "bookings": list, "more": more}, tx.Commit(ctx)
}

// Assigns cashbook bookings to an event, or ends their assignment when no
// event is given. Bookings already where they are asked to be stay as they are.
func (a *app) saveEventBookings(ctx context.Context, w http.ResponseWriter, r *http.Request) (any, error) {
	if _, role, err := a.auth(ctx, r); err != nil {
		return nil, err
	} else if !keepsBooks(role) {
		return nil, problem{403, "Write access is required."}
	}
	var q eventBookingChange
	if err := read(r, &q); err != nil {
		return nil, err
	}
	q.Reason = strings.TrimSpace(q.Reason)
	// The limits count characters, so a German reason has the same room as any other.
	reason := utf8.RuneCountInString(q.Reason)
	if !idPattern.MatchString(q.Request) || !idPattern.MatchString(q.Ledger) || (q.Event != "" && !idPattern.MatchString(q.Event)) ||
		len(q.Entries) == 0 || len(q.Entries) > 500 || reason < 3 || reason > 500 {
		return nil, fail("Select bookings and give a reason (3–500 characters).")
	}
	seen := map[string]bool{}
	for _, e := range q.Entries {
		if !key.MatchString(e.ID) || e.SourceRevision < 1 || e.Revision < 0 || seen[e.ID] {
			return nil, fail("Select bookings and give a reason (3–500 characters).")
		}
		seen[e.ID] = true
	}
	tx, err := a.db.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	if err = requireSession(ctx, tx, r, false); err != nil {
		return nil, err
	}
	// Wallet allocations take the same lock, so a receipt is never allocated
	// to wallets and assigned to an event at once.
	if _, err = tx.Exec(ctx, "SELECT pg_advisory_xact_lock(751025)"); err != nil {
		return nil, err
	}
	d, err := lockOnlineEvent(ctx, tx, r, q.Ledger)
	if err != nil {
		return nil, err
	}
	if !keepsBooks(d.Role) {
		return nil, problem{403, "Write access is required."}
	}
	ledger, closedYear, err := assignmentLedger(ctx, tx, q.Ledger)
	if err != nil {
		return nil, err
	}
	if ledger != q.Ledger {
		return nil, fail("Assign bookings of the general cashbook.")
	}
	if q.Event != "" {
		var inYear bool
		if err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT FROM events e JOIN events g ON g.fiscal_year=e.fiscal_year
			WHERE e.id=$1 AND g.id=$2 AND NOT e.general_ledger)`, q.Event, ledger).Scan(&inYear); err != nil {
			return nil, err
		}
		if !inYear {
			return nil, fail("Select an event of the same fiscal year.")
		}
	}
	encoded, err := json.Marshal(q)
	if err != nil {
		return nil, err
	}
	digest := hash(string(encoded))
	var saved []byte
	var owner string
	err = tx.QueryRow(ctx, "SELECT digest,actor::text FROM event_booking_revisions WHERE request=$1 LIMIT 1", q.Request).Scan(&saved, &owner)
	if err == nil {
		if owner != d.ID || !bytes.Equal(saved, digest) {
			return nil, problem{409, "This assignment request already has different details."}
		}
		return map[string]any{"changed": 0}, tx.Commit(ctx)
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return nil, err
	}
	if closedYear && d.Role != roleAdmin {
		return nil, problem{403, "Only an administrator can change assignments in a closed fiscal year."}
	}
	// An event with the result of its settlement sheet has that one result. A
	// request accepted before that result stays a retry without changes.
	if q.Event != "" {
		var documented bool
		if err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT FROM event_documented_results WHERE event=$1)", q.Event).Scan(&documented); err != nil {
			return nil, err
		}
		if documented {
			return nil, problem{409, "This event has the result of its settlement sheet. Remove it before assigning bookings."}
		}
	}
	if _, err = tx.Exec(ctx, "SELECT set_config('bonfire.device',$1,true)", d.ID); err != nil {
		return nil, err
	}
	// Every selected booking's state in one round trip: its kind and version,
	// its latest assignment, and whether it is allocated to event wallets.
	// The checks below then run in the order of the request, as before.
	ids := make([]string, len(q.Entries))
	for i, e := range q.Entries {
		ids[i] = e.ID
	}
	type bookingState struct {
		kind, event        string
		revision, current  int64
		allocatedToWallets bool
	}
	states := make(map[string]bookingState, len(ids))
	rows, err := tx.Query(ctx, `SELECT e.id,e.kind,e.revision,
		coalesce((SELECT max(revision) FROM event_booking_revisions WHERE ledger=$1 AND entry=e.id),0),
		coalesce((SELECT event::text FROM event_booking_revisions WHERE ledger=$1 AND entry=e.id ORDER BY revision DESC LIMIT 1),''),
		EXISTS(SELECT FROM wallet_receipt_links WHERE source_event=$1 AND receipt=e.id AND amount>0)
		FROM entries e WHERE e.event=$1 AND e.id=ANY($2::text[])`, ledger, ids)
	if err != nil {
		return nil, err
	}
	var id string
	var state bookingState
	if _, err = pgx.ForEachRow(rows, []any{&id, &state.kind, &state.revision, &state.current, &state.event, &state.allocatedToWallets}, func() error {
		states[id] = state
		return nil
	}); err != nil {
		return nil, err
	}
	var entries []string
	var sources, revisions []int64
	for _, e := range q.Entries {
		state, found := states[e.ID]
		if !found || state.revision != e.SourceRevision {
			return nil, problem{409, "A selected booking changed. Review it again."}
		}
		if !slices.Contains(assignableKinds, state.kind) {
			return nil, fail("Only income and expenses of the cashbook can be assigned to an event.")
		}
		if state.current != e.Revision {
			return nil, problem{409, "An assignment changed in the meantime. Refresh the list."}
		}
		if state.event == q.Event {
			continue
		}
		if q.Event != "" && state.kind == "income" && state.allocatedToWallets {
			return nil, problem{409, "A selected receipt is already allocated to event wallets. Remove that allocation first."}
		}
		entries = append(entries, e.ID)
		sources = append(sources, state.revision)
		revisions = append(revisions, state.current+1)
	}
	// The reason goes only into the protected store, with the audit row below.
	// One statement writes every change, in the order of the request.
	if len(entries) > 0 {
		if _, err = tx.Exec(ctx, `INSERT INTO event_booking_revisions(request,entry,digest,ledger,event,source_revision,revision,actor)
			SELECT $1,u.entry,$3,$4,nullif($5,'')::uuid,u.source,u.revision,$8
			FROM unnest($2::text[],$6::bigint[],$7::bigint[]) WITH ORDINALITY AS u(entry,source,revision,position) ORDER BY u.position`,
			q.Request, entries, digest, ledger, q.Event, sources, revisions, d.ID); err != nil {
			return nil, err
		}
	}
	changed := len(entries)
	if changed > 0 {
		action, workspace := "Veranstaltung zugeordnet", q.Event
		if q.Event == "" {
			action, workspace = "Veranstaltungszuordnung aufgehoben", ledger
		}
		// A change in a closed fiscal year alters a result already closed;
		// the audit trail says so.
		if closedYear {
			action += " im abgeschlossenen Geschäftsjahr"
		}
		if err = auditDecision(ctx, tx, workspace, d.User, action+" · "+auditWithheld, q.Request, q.Reason); err != nil {
			return nil, err
		}
	}
	return map[string]any{"changed": changed}, tx.Commit(ctx)
}

// What a workspace's view needs to know about assignments: an event gets the
// cashbook bookings assigned to it, the general cashbook the event each of
// its bookings belongs to. A description or event name from the other
// workspace is shown only to those who may open that workspace.
func assignmentDetails(ctx context.Context, tx pgx.Tx, d device, out map[string]any) error {
	var general bool
	if err := tx.QueryRow(ctx, "SELECT general_ledger FROM events WHERE id=$1", d.Event).Scan(&general); err != nil {
		return err
	}
	visible := `($2 IN ('Admin','Write') OR EXISTS(SELECT FROM grants_event g WHERE g.event=%s AND g.username=$3))`
	if general {
		rows, err := tx.Query(ctx, `SELECT b.entry,b.event::text,CASE WHEN `+strings.Replace(visible, "%s", "b.event", 1)+` THEN e.name ELSE '' END
			FROM event_bookings b JOIN events e ON e.id=b.event WHERE b.ledger=$1`, d.Event, d.Role, d.User)
		if err != nil {
			return err
		}
		assignments := map[string]map[string]string{}
		var entry, event, name string
		if _, err = pgx.ForEachRow(rows, []any{&entry, &event, &name}, func() error {
			assignments[entry] = map[string]string{"Event": event, "Name": name}
			return nil
		}); err != nil {
			return err
		}
		out["assignments"] = assignments
		return nil
	}
	rows, err := tx.Query(ctx, `WITH numbered AS (SELECT event,id,row_number() OVER (PARTITION BY event
			ORDER BY coalesce(data->>'Date',''),coalesce((data->>'PostingOrder')::numeric,0),id) AS number
		FROM settlement_entries WHERE event IN (SELECT ledger FROM event_bookings WHERE event=$1)
			AND data->>'Amount' IS NOT NULL AND kind<>'wallet-link')
		SELECT j.id,j.kind,coalesce(j.data->>'Date',''),
		CASE WHEN `+strings.Replace(visible, "%s", "b.ledger", 1)+` THEN coalesce(j.data->>'Label','') ELSE '' END,
		'',coalesce(j.data->>'Category',''),b.event::text,'',(j.data->>'Amount')::bigint,j.revision,b.revision,coalesce(n.number,0)
		FROM event_bookings b JOIN entries j ON j.event=b.ledger AND j.id=b.entry
		LEFT JOIN numbered n ON n.event=b.ledger AND n.id=b.entry
		WHERE b.event=$1 ORDER BY j.data->>'Date',j.id`, d.Event, d.Role, d.User)
	if err != nil {
		return err
	}
	assigned, err := pgx.CollectRows(rows, pgx.RowToStructByPos[eventBooking])
	if err != nil {
		return err
	}
	out["assigned"] = assigned
	// The cashbook its bookings come from; an event outside a fiscal year has none.
	var ledger string
	err = tx.QueryRow(ctx, `SELECT g.id::text FROM events e JOIN events g ON g.fiscal_year=e.fiscal_year AND g.general_ledger
		WHERE e.id=$1`, d.Event).Scan(&ledger)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return err
	}
	out["assignmentLedger"] = ledger
	return eventResultDetails(ctx, tx, d.Event, out)
}
