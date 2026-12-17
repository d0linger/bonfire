package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"unicode/utf8"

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
// the archived duplicate; mergeContact then ends it.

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
			AND e.kind NOT IN ('original','attachment','attachment-file','donor-link')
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
		if err = tx.QueryRow(ctx, "SELECT "+donorDetailsComplete("$1")+" AND "+movable+") AND (NOT "+donorDetailsComplete("$2")+" OR "+later+")", contact, keep).Scan(&lacking); err != nil {
			return nil, err
		}
	}
	return map[string]any{"bookings": uses, "keepLacksDonorDetails": lacking}, nil
}

// lockContacts takes the per-contact locks a contact save takes, in the
// order a batch of saves takes them (lockBatchResources), before any row of
// the directory is locked: paths that change several contacts then never
// wait on each other in a circle.
//
// The locks of the contact and donor paths, in the one order they are taken:
// the accounting lock (751025), event rows, a donation period
// (lockDonationPeriod), contacts (here, in hash order), directory rows,
// 'donation-refs', and a run's 'donation-protocol:'. A path may skip any of
// them, never take one after a later one: a batch save takes contacts and
// directory rows only, a merge and an identifier import the same, a
// FinanzOnline build the period, contacts, rows and references.
func lockContacts(ctx context.Context, tx pgx.Tx, ids ...string) error {
	_, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(id) FROM (SELECT DISTINCT hashtextextended(value,0) AS id
		FROM unnest($1::text[]) AS input(value) ORDER BY id) AS resources`, ids)
	return err
}

// seenUse is a booking of the duplicate as the browser saw it before moving.
type seenUse struct {
	Event, ID string
	Revision  int64
}

// mergedBooking: a booking a merge under way saw, and whether it was a
// reportable donation of the duplicate before it moved. Without a record,
// from a merge that was not begun, it is read from the duplicate at the end.
type mergedBooking struct {
	Event, ID  string
	Reportable *bool `json:",omitempty"`
}

// reportableOn: a donation e counts for the tax office as the contact c
// holds it: named, with valid details and born by the donation's date.
func reportableOn(c string) string {
	return "e.kind='donation' AND NOT coalesce((e.data->>'Retired')::boolean,false) AND coalesce(e.data->>'Status','')<>'Anonym' AND (e.data->>'Amount')::bigint>0 AND " +
		donorDetailsComplete(c) + " AND e.data->>'Date'>=(SELECT data->'Fields'->>'birth' FROM directory WHERE id=" + c + ")"
}

// mergeContact ends a merge in one transaction once the browser has saved
// the duplicate's bookings with the contact kept. Every booking that still
// names the duplicate must be one the browser saw at that revision, kept
// because it can no longer change; a booking added or changed meanwhile
// stops the merge, which is then run again. The donor keeps the identifier
// the tax office knows, and the duplicate is archived with a link to the
// contact kept. Only accounts that keep the books merge contacts.
func (a *app) mergeContact(ctx context.Context, w http.ResponseWriter, r *http.Request) (any, error) {
	var in struct {
		From, To, Reason string
		Seen             []seenUse
		// Begin records the merge before the browser moves any booking.
		Begin bool
	}
	if err := read(r, &in); err != nil {
		return nil, err
	}
	in.Reason = strings.TrimSpace(in.Reason)
	if !idPattern.MatchString(in.From) || !idPattern.MatchString(in.To) || in.From == in.To {
		return nil, fail("Select a contact.")
	}
	if len(in.Reason) < 3 {
		return nil, fail("Enter a reason.")
	}
	// The reason goes into each booking moved, which keeps it as its note.
	if utf8.RuneCountInString(in.Reason) > 500 {
		return nil, fail("Keep the reason to 500 characters.")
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
	if err = lockContacts(ctx, tx, in.From, in.To); err != nil {
		return nil, err
	}
	// Both rows stay as read until the end: a booking save that names the
	// duplicate waits, and then finds it archived.
	var open int
	if err = tx.QueryRow(ctx, `SELECT count(*) FROM (SELECT id FROM directory WHERE id IN ($1,$2)
		AND NOT coalesce((data->>'Retired')::boolean,false) ORDER BY id FOR UPDATE) c`, in.From, in.To).Scan(&open); err != nil {
		return nil, err
	}
	if open != 2 {
		return nil, problem{http.StatusConflict, "This contact is no longer available."}
	}
	// A contact that another merge under way moves bookings to stays until
	// that merge ends: archived now, it would leave them split.
	var into string
	err = tx.QueryRow(ctx, `SELECT coalesce(d.data->>'Label','') FROM contact_merges m JOIN directory d ON d.id=m.duplicate
		WHERE m.kept=$1 ORDER BY m.duplicate LIMIT 1`, in.From).Scan(&into)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return nil, err
	}
	if err == nil {
		return nil, problem{http.StatusConflict, "Finish the merge of " + into + " into this contact first."}
	}
	// A merge that began keeps its contact while that one is in use: some
	// bookings name it already.
	var begun, begunLabel string
	var recorded []mergedBooking
	err = tx.QueryRow(ctx, `SELECT m.kept,coalesce(k.data->>'Label',''),m.bookings FROM contact_merges m
		LEFT JOIN directory k ON k.id=m.kept WHERE m.duplicate=$1 FOR UPDATE OF m`, in.From).Scan(&begun, &begunLabel, &recorded)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return nil, err
	}
	if begun != "" && begun != in.To {
		return nil, problem{http.StatusConflict, "Finish the merge into " + begunLabel + " that began, then merge again if needed."}
	}
	// The bookings this merge saw, in every attempt of it: those recorded
	// keep what they were before they moved.
	known := map[[2]string]bool{}
	pairs := append([]mergedBooking{}, recorded...)
	for _, u := range recorded {
		known[[2]string{u.Event, u.ID}] = true
	}
	var fresh []mergedBooking
	for _, u := range in.Seen {
		if pair := [2]string{u.Event, u.ID}; !known[pair] {
			known[pair] = true
			fresh = append(fresh, mergedBooking{Event: u.Event, ID: u.ID})
		}
	}
	if in.Begin {
		// Still on the duplicate: a donation is reportable as it holds it.
		rows, err := tx.Query(ctx, `SELECT e.event::text,e.id::text FROM entries e JOIN jsonb_to_recordset($2::jsonb) AS m("Event" text,"ID" text)
			ON m."Event"=e.event::text AND m."ID"=e.id::text WHERE e.data->>'Contact'=$1 AND `+reportableOn("$1"), in.From, fresh)
		if err != nil {
			return nil, err
		}
		reportable := map[[2]string]bool{}
		for rows.Next() {
			var event, id string
			if err = rows.Scan(&event, &id); err != nil {
				rows.Close()
				return nil, err
			}
			reportable[[2]string{event, id}] = true
		}
		rows.Close()
		if err = rows.Err(); err != nil {
			return nil, err
		}
		for _, u := range fresh {
			flag := reportable[[2]string{u.Event, u.ID}]
			pairs = append(pairs, mergedBooking{Event: u.Event, ID: u.ID, Reportable: &flag})
		}
		if _, err = tx.Exec(ctx, `INSERT INTO contact_merges(duplicate,kept,bookings) VALUES($1,$2,$3)
			ON CONFLICT (duplicate) DO UPDATE SET bookings=EXCLUDED.bookings`, in.From, in.To, pairs); err != nil {
			return nil, err
		}
		return map[string]any{"begun": true}, tx.Commit(ctx)
	}
	pairs = append(pairs, fresh...)
	seen := map[[2]string]int64{}
	for _, u := range in.Seen {
		seen[[2]string{u.Event, u.ID}] = u.Revision
	}
	rows, err := tx.Query(ctx, `SELECT event::text,id,revision FROM entries WHERE data->>'Contact'=$1
		AND NOT coalesce((data->>'Retired')::boolean,false) AND kind NOT IN ('original','attachment','attachment-file','donor-link')`, in.From)
	if err != nil {
		return nil, err
	}
	left, err := pgx.CollectRows(rows, pgx.RowToStructByPos[seenUse])
	if err != nil {
		return nil, err
	}
	for _, u := range left {
		if revision, ok := seen[[2]string{u.Event, u.ID}]; !ok || revision != u.Revision {
			return nil, problem{http.StatusConflict, "A booking of this contact changed meanwhile. Refresh and merge again."}
		}
	}
	// Donations this merge moved, the bookings it saw that name the contact
	// kept now, are reported only while that contact holds the donor's
	// details and was born by each of them; a change meanwhile stops it.
	// Only a donation reportable on the duplicate has anything to lose: as
	// the merge's start recorded it, or as the duplicate holds it now, its
	// details completed meanwhile.
	var lost bool
	if err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT FROM entries e
		JOIN jsonb_to_recordset($2::jsonb) AS m("Event" text,"ID" text,"Reportable" boolean) ON m."Event"=e.event::text AND m."ID"=e.id::text
		WHERE e.data->>'Contact'=$1 AND e.kind='donation' AND NOT coalesce((e.data->>'Retired')::boolean,false)
		AND coalesce(e.data->>'Status','')<>'Anonym' AND (e.data->>'Amount')::bigint>0
		AND (coalesce(m."Reportable",false) OR `+donorDetailsComplete("$3")+` AND e.data->>'Date'>=(SELECT data->'Fields'->>'birth' FROM directory WHERE id=$3))
		AND NOT (`+donorDetailsComplete("$1")+` AND e.data->>'Date'>=(SELECT data->'Fields'->>'birth' FROM directory WHERE id=$1)))`,
		in.To, pairs, in.From).Scan(&lost); err != nil {
		return nil, err
	}
	if lost {
		return nil, problem{http.StatusConflict, "The donor details of the contact you keep changed during the merge. Enter its given name, family name and date of birth, then merge again."}
	}
	moved, err := keepReportedIdentifier(ctx, tx, name, in.From, in.To)
	if err != nil {
		return nil, err
	}
	var label string
	if err = tx.QueryRow(ctx, "SELECT coalesce(data->>'Label','') FROM directory WHERE id=$1", in.To).Scan(&label); err != nil {
		return nil, err
	}
	if _, err = tx.Exec(ctx, `UPDATE directory SET revision=revision+1,data=jsonb_set(data||'{"Retired":true}'::jsonb,'{Fields}',
		coalesce(data->'Fields','{}'::jsonb)||jsonb_build_object('lifecycle','Archiviert','lifecycleReason',$2::text,'mergedInto',$3::text))
		WHERE id=$1`, in.From, "Zusammengeführt mit "+label+": "+in.Reason, in.To); err != nil {
		return nil, err
	}
	if _, err = tx.Exec(ctx, "INSERT INTO audit(username,action,subject) VALUES($1,$2,$3)", name, "Kontakt zusammengeführt", in.From); err != nil {
		return nil, err
	}
	// The link a file for the tax office follows: written here alone, in the
	// merge's transaction, so it always names the contact the merge kept. The
	// contact kept is in use, so a link of its own from an earlier merge, which
	// a restore left behind, ends here: the links never turn back on themselves.
	if _, err = tx.Exec(ctx, "DELETE FROM contact_merge_links WHERE duplicate=$1", in.To); err != nil {
		return nil, err
	}
	if _, err = tx.Exec(ctx, `INSERT INTO contact_merge_links(duplicate,kept) VALUES($1,$2)
		ON CONFLICT (duplicate) DO UPDATE SET kept=excluded.kept,merged_at=now()`, in.From, in.To); err != nil {
		return nil, err
	}
	if _, err = tx.Exec(ctx, "DELETE FROM contact_merges WHERE duplicate=$1", in.From); err != nil {
		return nil, err
	}
	return map[string]any{"moved": moved, "kept": len(left)}, tx.Commit(ctx)
}

// donorDetailsComplete: the contact c holds the names and a valid date of
// birth, as the donation report reads them. A name of no-break spaces only
// is blank to the report as well.
func donorDetailsComplete(c string) string {
	named := func(field string) string {
		return "regexp_replace(coalesce(data->'Fields'->>'" + field + "',''),'^[[:space:]\u00a0\u2000-\u200a\u3000]+','')<>''"
	}
	return "coalesce((SELECT " + named("given") + " AND " + named("family") +
		" AND coalesce(data->'Fields'->>'birth','') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'" +
		" AND pg_input_is_valid(data->'Fields'->>'birth','date') FROM directory WHERE id=" + c + "),false)"
}

// reportedKey: an identifier the tax office already holds a reference for.
const reportedKey = "EXISTS(SELECT FROM donation_refs f WHERE f.donor=encode(sha256(convert_to(%s,'UTF8')),'hex'))"

// keepReportedIdentifier gives both contacts of one person the identifier
// the tax office knows, so the donor keeps the reference number it holds. The
// register answers each lookup with another encrypted value, so two lookups
// of one person differ: the contact kept takes the duplicate's when only
// that one was reported or it has none, otherwise the duplicate takes the
// kept one's. Only a duplicate of the same person moves it: both must hold
// the names and the date of birth the identifier was looked up for.
func keepReportedIdentifier(ctx context.Context, tx pgx.Tx, user, from, to string) (bool, error) {
	samePerson := namesMatch("k.data->'Fields'->>'given'", "d.data->'Fields'->>'given'") + " AND " +
		namesMatch("k.data->'Fields'->>'family'", "d.data->'Fields'->>'family'") +
		" AND coalesce(k.data->'Fields'->>'birth','')<>'' AND k.data->'Fields'->>'birth'=d.data->'Fields'->>'birth'"
	dupKey, keptKey := "d.data->'Fields'->>'vbpk'", "k.data->'Fields'->>'vbpk'"
	takeDuplicates := "coalesce(" + dupKey + ",'')<>'' AND coalesce(" + keptKey + ",'')<>" + dupKey +
		" AND (coalesce(" + keptKey + ",'')='' OR " + fmt.Sprintf(reportedKey, dupKey) + " AND NOT " + fmt.Sprintf(reportedKey, keptKey) + ")"
	tag, err := tx.Exec(ctx, `UPDATE directory k SET revision=k.revision+1,
		data=jsonb_set(k.data,'{Fields}',coalesce(k.data->'Fields','{}'::jsonb)||jsonb_build_object('vbpk',d.data->'Fields'->>'vbpk'))
		FROM directory d WHERE k.id=$2 AND d.id=$1 AND `+takeDuplicates+` AND `+samePerson, from, to)
	if err != nil {
		return false, err
	}
	moved := tag.RowsAffected() == 1
	if moved {
		if _, err = tx.Exec(ctx, "INSERT INTO audit(username,action,subject) VALUES($1,$2,$3)", user, "Spender-Kennzeichen übernommen", to); err != nil {
			return false, err
		}
	}
	// The duplicate keeps bookings that can no longer change: with the kept
	// contact's identifier the year's files total both under one donor.
	tag, err = tx.Exec(ctx, `UPDATE directory d SET revision=d.revision+1,
		data=jsonb_set(d.data,'{Fields}',coalesce(d.data->'Fields','{}'::jsonb)||jsonb_build_object('vbpk',k.data->'Fields'->>'vbpk'))
		FROM directory k WHERE d.id=$1 AND k.id=$2 AND coalesce(`+keptKey+`,'')<>'' AND coalesce(`+dupKey+`,'')<>`+keptKey+` AND `+samePerson, from, to)
	if err != nil {
		return false, err
	}
	if tag.RowsAffected() == 1 {
		if _, err = tx.Exec(ctx, "INSERT INTO audit(username,action,subject) VALUES($1,$2,$3)", user, "Spender-Kennzeichen übernommen", from); err != nil {
			return false, err
		}
	}
	// So do the duplicates merged into this one before, through each merge
	// of a merge: their bookings that could not move are the same donor's.
	rows, err := tx.Query(ctx, `WITH RECURSIVE earlier(id,depth) AS (SELECT id,1 FROM directory WHERE data->'Fields'->>'mergedInto'=$1
			UNION ALL SELECT x.id,earlier.depth+1 FROM directory x JOIN earlier ON x.data->'Fields'->>'mergedInto'=earlier.id WHERE earlier.depth<32)
		UPDATE directory d SET revision=d.revision+1,
		data=jsonb_set(d.data,'{Fields}',coalesce(d.data->'Fields','{}'::jsonb)||jsonb_build_object('vbpk',k.data->'Fields'->>'vbpk'))
		FROM directory k WHERE d.id IN (SELECT id FROM earlier) AND k.id=$2 AND coalesce(`+keptKey+`,'')<>'' AND coalesce(`+dupKey+`,'')<>`+keptKey+` AND `+samePerson+`
		RETURNING d.id`, from, to)
	if err != nil {
		return false, err
	}
	earlier, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return false, err
	}
	for _, id := range earlier {
		if _, err = tx.Exec(ctx, "INSERT INTO audit(username,action,subject) VALUES($1,$2,$3)", user, "Spender-Kennzeichen übernommen", id); err != nil {
			return false, err
		}
	}
	return moved, nil
}
