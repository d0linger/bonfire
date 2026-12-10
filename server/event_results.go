package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
)

// The result of an event as its settlement sheet states it (migrations/054.sql).
// It is the event's one result, so it is recorded only for an event that has
// none of its own: a closed event without a closing record, without entries
// and without cashbook bookings assigned to it.

type eventResultChange struct {
	Request, Event, Source, Reason string
	// Both amounts, or neither to remove the result.
	Receipts, Costs *int64
	// The revision the change is based on; 0 before the first one.
	Revision int64
}

// What an event's view and the event list show of it.
type documentedResult struct {
	Receipts, Costs int64
	Source          string
}

const maxDocumentedCents = 100000000000

func (a *app) saveEventResult(ctx context.Context, w http.ResponseWriter, r *http.Request) (any, error) {
	const adminOnly = "Only an administrator records the result of a settlement sheet."
	if _, role, err := a.auth(ctx, r); err != nil {
		return nil, err
	} else if role != roleAdmin {
		return nil, problem{403, adminOnly}
	}
	var q eventResultChange
	if err := read(r, &q); err != nil {
		return nil, err
	}
	q.Reason, q.Source = strings.TrimSpace(q.Reason), strings.TrimSpace(q.Source)
	reason := utf8.RuneCountInString(q.Reason)
	if !idPattern.MatchString(q.Request) || !idPattern.MatchString(q.Event) || q.Revision < 0 || reason < 3 || reason > 500 {
		return nil, fail("Give a reason (3–500 characters).")
	}
	removing := q.Receipts == nil && q.Costs == nil
	if removing {
		q.Source = ""
	} else if q.Receipts == nil || q.Costs == nil || *q.Receipts < 0 || *q.Costs < 0 ||
		*q.Receipts > maxDocumentedCents || *q.Costs > maxDocumentedCents || q.Source == "" || utf8.RuneCountInString(q.Source) > 200 {
		return nil, fail("Enter the income, the expenses and the settlement sheet they come from (up to 200 characters).")
	}
	tx, err := a.db.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	if err = requireSession(ctx, tx, r, false); err != nil {
		return nil, err
	}
	// Assignments take the same lock, so an event never gets a result from
	// its sheet and assigned cashbook bookings at once.
	if _, err = tx.Exec(ctx, "SELECT pg_advisory_xact_lock(751025)"); err != nil {
		return nil, err
	}
	d, err := lockOnlineEvent(ctx, tx, r, q.Event)
	if err != nil {
		return nil, err
	}
	if d.Role != roleAdmin {
		return nil, problem{403, adminOnly}
	}
	encoded, err := json.Marshal(q)
	if err != nil {
		return nil, err
	}
	digest := hash(string(encoded))
	var saved []byte
	var owner string
	err = tx.QueryRow(ctx, "SELECT digest,actor::text FROM event_result_revisions WHERE request=$1", q.Request).Scan(&saved, &owner)
	if err == nil {
		if owner != d.ID || !bytes.Equal(saved, digest) {
			return nil, problem{409, "This request already has different details."}
		}
		return map[string]any{"changed": 0}, tx.Commit(ctx)
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return nil, err
	}
	blocker, err := sheetBlocker(ctx, tx, q.Event)
	if err != nil {
		return nil, err
	}
	if blocker != "" {
		return nil, problem{409, blocker}
	}
	var current int64
	var present bool
	if err = tx.QueryRow(ctx, `SELECT coalesce(max(revision),0),EXISTS(SELECT FROM event_documented_results WHERE event=$1)
		FROM event_result_revisions WHERE event=$1`, q.Event).Scan(&current, &present); err != nil {
		return nil, err
	}
	if current != q.Revision {
		return nil, problem{409, "The result from the settlement sheet changed in the meantime. Refresh the page."}
	}
	if removing && !present {
		return nil, fail("This event has no result from a settlement sheet.")
	}
	if _, err = tx.Exec(ctx, "SELECT set_config('bonfire.device',$1,true)", d.ID); err != nil {
		return nil, err
	}
	// The reason goes only into the protected store, with the audit row below.
	if _, err = tx.Exec(ctx, `INSERT INTO event_result_revisions(request,digest,event,receipts,costs,source,revision,actor)
		VALUES($1,$2,$3,$4,$5,$6,$7,$8)`, q.Request, digest, q.Event, q.Receipts, q.Costs, q.Source, current+1, d.ID); err != nil {
		return nil, err
	}
	action := "Ergebnis laut Abrechnung erfasst"
	if removing {
		action = "Ergebnis laut Abrechnung entfernt"
	}
	if err = auditDecision(ctx, tx, q.Event, d.User, action+" · "+auditWithheld, q.Request, q.Reason); err != nil {
		return nil, err
	}
	return map[string]any{"changed": 1}, tx.Commit(ctx)
}

// Why an event cannot take the result of a settlement sheet, or "" if it can.
func sheetBlocker(ctx context.Context, tx pgx.Tx, event string) (string, error) {
	var blocker string
	err := tx.QueryRow(ctx, `SELECT CASE
		WHEN e.general_ledger THEN 'A cashbook has no result from a settlement sheet.'
		WHEN NOT e.closed THEN 'Only a closed event takes the result of a settlement sheet.'
		-- An event closed in BONFIRE without any entry or assignment settled
		-- nothing here, so its sheet's result can still be recorded.
		WHEN EXISTS(SELECT FROM event_closures WHERE event=e.id) AND (EXISTS(SELECT FROM entries WHERE event=e.id)
			OR EXISTS(SELECT FROM event_bookings WHERE event=e.id)) THEN 'This event was settled in BONFIRE; its result comes from its bookings.'
		-- Any entry of its own, a wallet or a count too, means it was kept in BONFIRE.
		WHEN EXISTS(SELECT FROM entries WHERE event=e.id)
			OR EXISTS(SELECT FROM wallet_receipt_links WHERE event=e.id AND amount>0) THEN 'This event has entries of its own; its result comes from them.'
		WHEN EXISTS(SELECT FROM event_bookings WHERE event=e.id) THEN 'Remove the cashbook bookings assigned to this event first.'
		ELSE '' END FROM events e WHERE e.id=$1`, event).Scan(&blocker)
	return blocker, err
}

// An event's result from its settlement sheet, if it has one, the revision
// the next change is based on, and whether the event can take one.
func eventResultDetails(ctx context.Context, tx pgx.Tx, event string, out map[string]any) error {
	var revision int64
	var receipts, costs *int64
	var source *string
	if err := tx.QueryRow(ctx, `SELECT (SELECT coalesce(max(revision),0) FROM event_result_revisions WHERE event=$1),
		d.receipts,d.costs,d.source FROM (SELECT) one LEFT JOIN event_documented_results d ON d.event=$1`,
		event).Scan(&revision, &receipts, &costs, &source); err != nil {
		return err
	}
	out["documentedRevision"], out["documented"] = revision, nil
	if receipts != nil && costs != nil && source != nil {
		out["documented"] = documentedResult{Receipts: *receipts, Costs: *costs, Source: *source}
	}
	blocker, err := sheetBlocker(ctx, tx, event)
	// The reason is shown where the result would be recorded, so the way to it is known.
	out["sheetAllowed"], out["sheetBlocker"] = blocker == "", blocker
	return err
}
