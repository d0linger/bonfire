package main

import (
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

// Unicode White_Space characters recognized by strings.TrimSpace.
const trimWhitespace = " \t\n\v\f\r\u0085\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000"

type donationCommand struct {
	Action, Period, Report, Request, Digest, Reason string
	// Keys: the identifiers a register lookup returned, for the action "vbPK".
	Keys []donorKey
	// File: FinanzOnline's protocol, for the action "Protokoll".
	File string
	// MessageRef: for the action "Übermittelt", the file uploaded to
	// FinanzOnline; empty when the run went another way.
	MessageRef string
}

// The person a donation names. Postal code and town are optional on the
// federation's sheet; the identifier (vbPK) is what the tax office matches.
type donationPerson struct{ Vorname, Nachname, Geburtsdatum, PLZ, Ort, VBPK string }

// A booking's ID is unique only within its workspace, so a line names the
// workspace by ID as well as by name.
type donationLine struct {
	Vorgang, Datum, Kontakt, Arbeitsbereich, ArbeitsbereichID string
	Revision, BetragCent                                      int64
	Person                                                    donationPerson
}

// An exclusion for incomplete donor details names its contact, so the file
// for the tax office can hold back a donor reported before.
type excludedDonation struct {
	Vorgang, Grund, ArbeitsbereichID string
	Kontakt                          string `json:",omitempty"`
}
type donationSnapshot struct {
	Format, Veranstaltung, Meldezeitraum string
	Spenden                              []donationLine
	Ausgeschlossen                       []excludedDonation
	SummeCent                            int64
}

// The donations a review run holds: those of its workspace, and in a general
// cashbook those of every workspace, since the tax office takes one yearly
// total per donor from the organization.
func donationBytes(ctx context.Context, tx pgx.Tx, event, period string) ([]byte, string, error) {
	return donationSnapshotBytes(ctx, tx, event, period, false)
}

// A review run approved before format 2 held its own workspace's donations
// with name and date of birth alone; its export is checked against the same.
type legacyPerson struct{ Vorname, Nachname, Geburtsdatum string }
type legacyLine struct {
	Vorgang, Datum       string
	Revision, BetragCent int64
	Person               legacyPerson
}

// legacyExclusion: format 1 names no contact, so a run rebuilt from the same
// data keeps its digest.
type legacyExclusion struct{ Vorgang, Grund string }
type legacySnapshot struct {
	Format, Veranstaltung, Meldezeitraum string
	Spenden                              []legacyLine
	Ausgeschlossen                       []legacyExclusion
	SummeCent                            int64
}

// excludedDetail says where a donation left out of a review stands and what
// it lacks, for one the reviewing workspace does not hold itself. It goes
// beside the snapshot, never into it: an approval binds to the snapshot's
// digest, which stays the same.
type excludedDetail struct {
	Vorgang, ArbeitsbereichID, Datum, Bezeichnung, Geschaeftsjahr string
	Revision                                                      int64
	Kassenbuch, Abgeschlossen, OhneKontakt                        bool
}

func excludedDetails(ctx context.Context, tx pgx.Tx, raw []byte, revisions map[[2]string]int64) ([]excludedDetail, error) {
	var snapshot struct{ Ausgeschlossen []excludedDonation }
	if err := json.Unmarshal(raw, &snapshot); err != nil {
		return nil, err
	}
	// One query for all of them. A donation corrected since the snapshot is
	// left out here: what is shown and the revision an assignment is made for
	// describe the one state the snapshot saw, and loading the review again
	// shows the correction.
	type wanted struct {
		ArbeitsbereichID, Vorgang string
		Revision                  int64
	}
	pairs := []wanted{}
	for _, x := range snapshot.Ausgeschlossen {
		// An anonymous donation is named by its identifier and reason alone.
		if idPattern.MatchString(x.ArbeitsbereichID) && x.Grund != "Anonym" {
			pairs = append(pairs, wanted{x.ArbeitsbereichID, x.Vorgang, revisions[[2]string{x.ArbeitsbereichID, x.Vorgang}]})
		}
	}
	rows, err := tx.Query(ctx, `SELECT x."Vorgang",x."ArbeitsbereichID",coalesce(e.data->>'Date',''),coalesce(e.data->>'Label',''),coalesce(y.name,''),
 e.revision,w.general_ledger,w.closed,btrim(`+donationContact+`)=''
 FROM jsonb_to_recordset($1::jsonb) x("ArbeitsbereichID" text,"Vorgang" text,"Revision" bigint)
 JOIN entries e ON e.event::text=x."ArbeitsbereichID" AND e.id=x."Vorgang" AND e.kind='donation' AND e.revision=x."Revision"
 JOIN events w ON w.id=e.event LEFT JOIN fiscal_years y ON y.id=w.fiscal_year ORDER BY e.data->>'Date',e.id`, pairs)
	if err != nil {
		return nil, err
	}
	out, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (excludedDetail, error) {
		var v excludedDetail
		err := row.Scan(&v.Vorgang, &v.ArbeitsbereichID, &v.Datum, &v.Bezeichnung, &v.Geschaeftsjahr, &v.Revision, &v.Kassenbuch, &v.Abgeschlossen, &v.OhneKontakt)
		return v, err
	})
	if err != nil {
		return nil, err
	}
	return append([]excludedDetail{}, out...), nil
}

// holdWorkspaceState keeps workspaces closed or open while a transaction
// relies on it: donor assignments count only while their donation's
// workspace is closed. Closing and reopening take the lock alone; an
// assignment's save and a file for the tax office share it, so they never
// wait on each other, only on a closing or reopening under way.
func holdWorkspaceState(ctx context.Context, tx pgx.Tx, spaces []string, shared bool) error {
	take := "pg_advisory_xact_lock"
	if shared {
		take = "pg_advisory_xact_lock_shared"
	}
	_, err := tx.Exec(ctx, `SELECT `+take+`(id) FROM (SELECT DISTINCT hashtextextended('workspace-closed:'||value,0) AS id
		FROM unnest($1::text[]) AS input(value) ORDER BY id) AS resources`, spaces)
	return err
}

// donorLinkKey names the one assignment of a donor to a donation kept in a
// closed workspace; hashed, so a long donation ID still gives a valid key.
func donorLinkKey(workspace, donation string) string {
	return countKey("donor-link", workspace, donation)
}

// donationContact is the contact a donation names for its report: while its
// own workspace is closed, the donor assigned to it from a general cashbook,
// or else its own. The assignment holds for the revision of the donation it
// was made for: a workspace reopened is corrected in its own bookings, and
// that correction stands when it is closed again. It reads a donation e of
// the workspace w.
const donationContact = `coalesce(nullif(btrim((SELECT l.data->>'Contact' FROM entries l JOIN events g ON g.id=l.event AND g.general_ledger
 WHERE w.closed AND l.kind='donor-link' AND l.data->>'Reference'=e.id AND l.data->'Fields'->>'workspace'=w.id::text
 AND l.data->'Fields'->>'revision'=e.revision::text ORDER BY l.event LIMIT 1)),''),e.data->>'Contact','')`

// checkDonorLink admits the assignment of a donor to a donation of a closed
// workspace: in an open general cashbook, with donor access, to a donation and
// a contact that exist, with a reason. The donation itself stays as it was
// closed; the review reads the assignment beside it.
func checkDonorLink(ctx context.Context, tx pgx.Tx, d device, o op) error {
	if !d.Donor {
		return problem{403, "Unlock the reporting data to assign a donor."}
	}
	space := o.Data.Fields["workspace"]
	if !idPattern.MatchString(space) || o.Data.Reference == "" || o.Target != donorLinkKey(space, o.Data.Reference) ||
		o.Data.Contact == "" || len(strings.TrimSpace(o.Data.Note)) < 3 {
		return fail("Select the donation and the donor, and give a reason.")
	}
	// The label is read without donor access: it names no donation or donor.
	if o.Data.Label != "Donor assignment" {
		return fail("A donor assignment is labelled Donor assignment.")
	}
	// The donation's workspace stays closed until the assignment is saved: a
	// reopening, which would suspend it, waits.
	if err := holdWorkspaceState(ctx, tx, []string{space}, true); err != nil {
		return err
	}
	var general, closed bool
	var revision int64
	err := tx.QueryRow(ctx, `SELECT (SELECT general_ledger FROM events WHERE id=$1),w.closed,e.revision FROM entries e JOIN events w ON w.id=e.event
 WHERE e.event=$2::uuid AND e.id=$3 AND e.kind='donation'`, d.Event, space, o.Data.Reference).Scan(&general, &closed, &revision)
	if errors.Is(err, pgx.ErrNoRows) {
		return problem{409, "This donation is no longer available."}
	}
	if err != nil {
		return err
	}
	if !general {
		return fail("Assign donors in an open general cashbook.")
	}
	if !closed {
		return fail("Correct the donation in its own workspace, which is open.")
	}
	if o.Data.Fields["revision"] != strconv.FormatInt(revision, 10) {
		return problem{409, "The donation has changed since the review was loaded. Load the review again."}
	}
	var known bool
	if err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT FROM directory WHERE id=$1)", o.Data.Contact).Scan(&known); err != nil {
		return err
	}
	if !known {
		return fail("Select a contact from the directory.")
	}
	// A donation has one assignment, changed in the cashbook that holds it.
	// The lock orders two first assignments from different cashbooks.
	if _, err = tx.Exec(ctx, "SELECT pg_advisory_xact_lock(hashtextextended($1,0))", o.Target); err != nil {
		return err
	}
	var elsewhere bool
	// One made for an earlier revision of the donation no longer counts and
	// does not hold it.
	if err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT FROM entries WHERE kind='donor-link' AND id=$1 AND event<>$2 AND data->'Fields'->>'revision'=$3)",
		o.Target, d.Event, strconv.FormatInt(revision, 10)).Scan(&elsewhere); err != nil {
		return err
	}
	if elsewhere {
		return problem{409, "This donation's donor is assigned in another fiscal year's general cashbook. Change it there."}
	}
	return nil
}

// incompleteDonor is the reason a donation is left out for its donor's details.
const incompleteDonor = "Personendaten unvollständig oder ungültig"

// lockDonationPeriod serializes the steps of review runs of a reporting period
// with the removal or move of a donation reported in it. It comes after the
// accounting and event locks and before any contact lock (see lockContacts):
// a removal takes no contact lock, and a FinanzOnline build takes its
// contacts after it.
func lockDonationPeriod(ctx context.Context, tx pgx.Tx, period string) error {
	_, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock(hashtextextended('donation-period:'||$1,0))", period)
	return err
}

func donationSnapshotBytes(ctx context.Context, tx pgx.Tx, event, period string, legacy bool) ([]byte, string, error) {
	return donationSnapshotRead(ctx, tx, event, period, legacy, nil)
}

// donationSnapshotRead builds the snapshot; with revisions given, it also
// notes the revision each excluded donation had in it, keyed by workspace and
// donation, so what is shown beside the snapshot names the same state.
func donationSnapshotRead(ctx context.Context, tx pgx.Tx, event, period string, legacy bool, revisions map[[2]string]int64) ([]byte, string, error) {
	snapshot := donationSnapshot{"BONFIRE-Spendenpruefung/2", event, period, []donationLine{}, []excludedDonation{}, 0}
	rows, err := tx.Query(ctx, `SELECT e.id,e.revision,e.data->>'Date',(e.data->>'Amount')::bigint,
 coalesce(e.data->>'Status',''),`+donationContact+`,w.name,w.id::text,coalesce(c.data->'Fields'->>'given',''),coalesce(c.data->'Fields'->>'family',''),
 coalesce(c.data->'Fields'->>'birth',''),coalesce(c.data->'Fields'->>'zip',''),coalesce(c.data->'Fields'->>'town',''),coalesce(c.data->'Fields'->>'vbpk','')
 FROM entries e JOIN events w ON w.id=e.event LEFT JOIN directory c ON c.id=`+donationContact+`
 WHERE (e.event=$1 OR NOT $4 AND (SELECT general_ledger FROM events WHERE id=$1)) AND e.kind='donation'
 AND coalesce(nullif(btrim(e.data->'Fields'->>'reporting',$3),''),left(e.data->>'Date',4))=$2 ORDER BY e.id,e.event`, event, period, trimWhitespace, legacy)
	if err != nil {
		return nil, "", err
	}
	defer rows.Close()
	for rows.Next() {
		var line donationLine
		var status string
		p := &line.Person
		if err = rows.Scan(&line.Vorgang, &line.Revision, &line.Datum, &line.BetragCent, &status, &line.Kontakt, &line.Arbeitsbereich, &line.ArbeitsbereichID,
			&p.Vorname, &p.Nachname, &p.Geburtsdatum, &p.PLZ, &p.Ort, &p.VBPK); err != nil {
			return nil, "", err
		}
		reason := ""
		switch {
		case status == "Anonym":
			reason = "Anonym"
		case strings.TrimSpace(p.Vorname) == "" || strings.TrimSpace(p.Nachname) == "" || !date(p.Geburtsdatum) || p.Geburtsdatum > line.Datum:
			reason = incompleteDonor
		case line.BetragCent <= 0:
			reason = "Betrag prüfen"
		}
		if reason != "" {
			x := excludedDonation{Vorgang: line.Vorgang, Grund: reason, ArbeitsbereichID: line.ArbeitsbereichID}
			if reason == incompleteDonor {
				x.Kontakt = line.Kontakt
			}
			if revisions != nil {
				revisions[[2]string{line.ArbeitsbereichID, line.Vorgang}] = line.Revision
			}
			snapshot.Ausgeschlossen = append(snapshot.Ausgeschlossen, x)
			continue
		}
		snapshot.Spenden = append(snapshot.Spenden, line)
		snapshot.SummeCent += line.BetragCent
	}
	if err = rows.Err(); err != nil {
		return nil, "", err
	}
	var shown any = snapshot
	if legacy {
		shown = legacyOf(snapshot)
	}
	raw, err := json.MarshalIndent(shown, "", "  ")
	if err != nil {
		return nil, "", err
	}
	return raw, hex.EncodeToString(hash(string(raw))), nil
}

// legacyOf renders a snapshot as format 1 held it, to compare with a run of
// that format.
func legacyOf(snapshot donationSnapshot) legacySnapshot {
	old := legacySnapshot{"BONFIRE-Spendenpruefung/1", snapshot.Veranstaltung, snapshot.Meldezeitraum, []legacyLine{}, []legacyExclusion{}, snapshot.SummeCent}
	for _, x := range snapshot.Ausgeschlossen {
		old.Ausgeschlossen = append(old.Ausgeschlossen, legacyExclusion{x.Vorgang, x.Grund})
	}
	for _, l := range snapshot.Spenden {
		old.Spenden = append(old.Spenden, legacyLine{l.Vorgang, l.Datum, l.Revision, l.BetragCent, legacyPerson{l.Person.Vorname, l.Person.Nachname, l.Person.Geburtsdatum}})
	}
	return old
}

func donationStepAllowed(from, to string) bool {
	switch to {
	case "Exportiert":
		return from == "Geprüft"
	case "Übermittelt":
		// Recorded again, it names the file really uploaded.
		return from == "Exportiert" || from == "Übermittelt"
	case "Bestätigt":
		return from == "Übermittelt"
	case "Korrektur":
		return from == "Geprüft" || from == "Exportiert" || from == "Übermittelt" || from == "Bestätigt"
	}
	return false
}

func (a *app) donationReports(ctx context.Context, w http.ResponseWriter, r *http.Request) (any, error) {
	var q donationCommand
	if err := read(r, &q); err != nil {
		return nil, err
	}
	tx, err := a.db.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	d, err := lock(ctx, tx, r)
	if err != nil {
		return nil, err
	}
	if !d.Donor || !keepsBooks(d.Role) {
		return nil, problem{403, "An approved reporting profile is required."}
	}
	if q.Action == "vbPK" {
		return importDonorKeys(ctx, tx, d, q.Keys)
	}
	if q.Action == "Protokoll" {
		return readTaxProtocol(ctx, tx, d, q.File)
	}
	q.Period = strings.TrimSpace(q.Period)
	q.Reason = strings.TrimSpace(q.Reason)
	if len(q.Period) > 100 {
		// Legacy periods remain accessible only within the event that owns them.
		var exists bool
		err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT FROM entries WHERE event=$1 AND kind='donation' AND btrim(data->'Fields'->>'reporting',$3)=$2)
         OR EXISTS(SELECT FROM donation_reports WHERE event=$1 AND period=$2)`, d.Event, q.Period, trimWhitespace).Scan(&exists)
		if err != nil {
			return nil, err
		}
		if !exists {
			return nil, fail("Unknown reporting period.")
		}
	}
	if q.Period == "" {
		return nil, fail("Enter a reporting period.")
	}
	if q.Action == "Verlauf" {
		rows, err := tx.Query(ctx, `SELECT r.id::text,r.previous::text,r.digest,s.status,s.actor,s.evidence,s.at::text,coalesce(s.message_ref,'') AS file FROM donation_reports r
  JOIN donation_report_steps s ON s.report=r.id WHERE r.event=$1 AND r.period=$2 ORDER BY s.seq`, d.Event, q.Period)
		if err != nil {
			return nil, err
		}
		return pgx.CollectRows(rows, pgx.RowToMap)
	}
	if q.Action == "Dateien" {
		// The files built for FinanzOnline, for recording which one was uploaded.
		rows, err := tx.Query(ctx, `SELECT t.message_ref AS ref,t.report::text AS report,t.created_at::text AS at,t.protocol_at IS NOT NULL AS read
  FROM donation_transmissions t JOIN donation_reports r ON r.id=t.report WHERE r.event=$1 AND r.period=$2 ORDER BY t.created_at`, d.Event, q.Period)
		if err != nil {
			return nil, err
		}
		return pgx.CollectRows(rows, pgx.RowToMap)
	}
	if q.Action == "Vorschau" {
		revisions := map[[2]string]int64{}
		raw, digest, err := donationSnapshotRead(ctx, tx, d.Event, q.Period, false, revisions)
		if err != nil {
			return nil, err
		}
		if err = audit(ctx, tx, d.Event, d.User, "Spendenprüfliste eingesehen", d.ID); err != nil {
			return nil, err
		}
		details, err := excludedDetails(ctx, tx, raw, revisions)
		if err != nil {
			return nil, err
		}
		return map[string]any{"daten": json.RawMessage(raw), "sha256": digest, "details": details}, tx.Commit(ctx)
	}
	if !idPattern.MatchString(q.Report) {
		return nil, fail("Select a review run.")
	}
	// A run's file reads donor assignments, which hold only while their
	// donation's workspace is closed: those workspaces are neither closed nor
	// reopened until the file is recorded (holdWorkspaceState).
	if q.Action == "FinanzOnline" {
		var spaces []string
		if err = tx.QueryRow(ctx, `SELECT coalesce(array_agg(DISTINCT l->>'ArbeitsbereichID'),'{}') FROM donation_reports r,
			jsonb_array_elements(coalesce(convert_from(r.payload,'UTF8')::jsonb->'Spenden','[]')||coalesce(convert_from(r.payload,'UTF8')::jsonb->'Ausgeschlossen','[]')) l
			WHERE r.id=$1::uuid AND r.event=$2`, q.Report, d.Event).Scan(&spaces); err != nil {
			return nil, err
		}
		if err = holdWorkspaceState(ctx, tx, spaces, true); err != nil {
			return nil, err
		}
	}
	// A general cashbook's run reads donations of workspaces this request
	// holds no lock on: their removal waits for the same lock of the period.
	if err = lockDonationPeriod(ctx, tx, q.Period); err != nil {
		return nil, err
	}
	if q.Action != "Datei" && q.Action != "FinanzOnline" {
		if !idPattern.MatchString(q.Request) || len(q.Reason) < 5 || len(q.Reason) > 500 {
			return nil, fail("Enter a reason or provide external evidence.")
		}
		var same bool
		if q.Action != "Übermittelt" {
			q.MessageRef = ""
		}
		err = tx.QueryRow(ctx, `SELECT r.id=$2 AND r.event=$3 AND r.period=$4 AND s.status=$5 AND s.actor=$6 AND s.evidence=$7 AND (s.status<>'Geprüft' OR r.digest=$8)
      AND coalesce(s.message_ref,'')=$9
      FROM donation_report_steps s JOIN donation_reports r ON r.id=s.report WHERE s.request_id=$1`, q.Request, q.Report, d.Event, q.Period, q.Action, d.User, q.Reason, q.Digest, q.MessageRef).Scan(&same)
		if err == nil {
			if !same {
				return nil, fail("This decision ID has already been used.")
			}
			return q.Action, tx.Commit(ctx)
		}
		if !errors.Is(err, pgx.ErrNoRows) {
			return nil, err
		}
	}
	// A closed cashbook still records what happened to a file it released:
	// its transmission and the tax office's confirmation change no data.
	if d.Closed && q.Action != "Datei" && q.Action != "FinanzOnline" && q.Action != "Übermittelt" && q.Action != "Bestätigt" {
		return nil, problem{409, "This cashbook is closed. Review the donations in an open general cashbook, or reopen this one."}
	}
	var raw []byte
	var digest, status string
	if q.Action == "Geprüft" {
		raw, digest, err = donationBytes(ctx, tx, d.Event, q.Period)
		if err != nil {
			return nil, err
		}
		if digest != q.Digest {
			return nil, fail("The review data has changed. Check the preview again.")
		}
		var previous *string
		var lastStatus string
		err = tx.QueryRow(ctx, `SELECT r.id::text,s.status FROM donation_reports r JOIN donation_report_steps s ON s.report=r.id WHERE r.event=$1 AND r.period=$2 ORDER BY s.seq DESC LIMIT 1`, d.Event, q.Period).Scan(&previous, &lastStatus)
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return nil, err
		}
		if previous != nil && *previous != q.Report && lastStatus != "Korrektur" {
			return nil, fail("Select an existing review run for correction.")
		}
		_, err = tx.Exec(ctx, `INSERT INTO donation_reports(id,event,period,previous,payload,digest) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(id) DO NOTHING`, q.Report, d.Event, q.Period, previous, raw, digest)
		if err != nil {
			return nil, err
		}
	}
	err = tx.QueryRow(ctx, `SELECT payload,digest,coalesce((SELECT status FROM donation_report_steps WHERE report=r.id ORDER BY seq DESC LIMIT 1),'') FROM donation_reports r WHERE id=$1 AND event=$2 AND period=$3`, q.Report, d.Event, q.Period).Scan(&raw, &digest, &status)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, fail("Unknown review run.")
	}
	if err != nil {
		return nil, err
	}
	if q.Action == "FinanzOnline" {
		return taxOfficeFile(ctx, tx, d, q, raw, status)
	}
	if q.Action == "Datei" {
		var released bool
		if err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM donation_report_steps WHERE report=$1 AND status='Exportiert')", q.Report).Scan(&released); err != nil {
			return nil, err
		}
		if !released {
			return nil, fail("Approve the export first.")
		}
		if err = audit(ctx, tx, d.Event, d.User, "Spendenexport abgerufen", q.Report); err != nil {
			return nil, err
		}
		return map[string]any{"datei": string(raw), "sha256": digest}, tx.Commit(ctx)
	}
	if !(status == "" && q.Action == "Geprüft") && !donationStepAllowed(status, q.Action) {
		return nil, fail("Invalid status transition. Reload the history.")
	}
	if q.Action == "Exportiert" {
		var stored struct{ Format string }
		if err = json.Unmarshal(raw, &stored); err != nil {
			return nil, err
		}
		_, current, err := donationSnapshotBytes(ctx, tx, d.Event, q.Period, stored.Format == "BONFIRE-Spendenpruefung/1")
		if err != nil {
			return nil, err
		}
		if current != digest {
			return nil, fail("The data has changed. Start a correction run.")
		}
	}
	if q.Action == "Übermittelt" {
		if err = checkTransmittedFile(ctx, tx, q, status); err != nil {
			return nil, err
		}
	}
	// A run transmitted with a file is confirmed or corrected once that
	// file's protocol has been read. Until then the transmission can still be
	// recorded with the file really uploaded; afterwards it could not, and no
	// protocol would ever settle what the tax office holds.
	if q.Action == "Bestätigt" || q.Action == "Korrektur" {
		var unread bool
		if err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT FROM donation_transmissions t WHERE t.message_ref=`+sentFileOf("$1::uuid")+` AND t.protocol_at IS NULL)`,
			q.Report).Scan(&unread); err != nil {
			return nil, err
		}
		if unread {
			return nil, fail("Read FinanzOnline's protocol of the file uploaded first, or record the transmission with the file really uploaded.")
		}
	}
	// Stamped after the period's lock, so the times of steps and files
	// follow the order in which they really happened.
	_, err = tx.Exec(ctx, "INSERT INTO donation_report_steps(request_id,report,status,actor,evidence,at,message_ref) VALUES($1,$2,$3,$4,$5,clock_timestamp(),NULLIF($6,''))",
		q.Request, q.Report, q.Action, d.User, q.Reason, q.MessageRef)
	if err != nil {
		return nil, err
	}
	if err = audit(ctx, tx, d.Event, d.User, "Spendenprüflauf · "+q.Action, q.Report); err != nil {
		return nil, err
	}
	return q.Action, tx.Commit(ctx)
}

// checkTransmittedFile: a transmission recorded with a file names one built
// for this run, from an approved state that no other run of the year
// transmitted after it was built; a file built before that holds an older
// baseline and could report donors twice. A transmission is recorded again,
// to name the file really uploaded, only while no protocol of the run has
// been read.
func checkTransmittedFile(ctx context.Context, tx pgx.Tx, q donationCommand, status string) error {
	if status == "Übermittelt" {
		var read bool
		if err := tx.QueryRow(ctx, "SELECT EXISTS(SELECT FROM donation_transmissions WHERE report=$1 AND protocol_at IS NOT NULL)", q.Report).Scan(&read); err != nil {
			return err
		}
		if read {
			return fail("FinanzOnline's protocol of this run has been read already; its transmission stays as recorded.")
		}
	}
	// A year goes to the tax office one way: through the federation's sheet
	// or with files from here, whose references only files from here change.
	var other bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT FROM donation_reports r WHERE r.period=$1 AND r.id<>$2
		AND EXISTS(SELECT FROM donation_report_steps s WHERE s.report=r.id AND s.status='Übermittelt')
		AND (`+sentFileOf("r.id")+` IS NULL)=($3<>''))`, q.Period, q.Report, q.MessageRef).Scan(&other); err != nil {
		return err
	}
	if other && q.MessageRef != "" {
		return fail("This year was reported with the federation sheet. Correct it with the federation sheet (Excel) too.")
	}
	if other {
		return fail("This year was reported to FinanzOnline with a file from here. Record the transmission with the file uploaded.")
	}
	if q.MessageRef == "" {
		return nil
	}
	var built time.Time
	err := tx.QueryRow(ctx, "SELECT created_at FROM donation_transmissions WHERE message_ref=$1 AND report=$2", q.MessageRef, q.Report).Scan(&built)
	if errors.Is(err, pgx.ErrNoRows) {
		return fail("Select a file built for this review run.")
	}
	if err != nil {
		return err
	}
	var stale bool
	// Only runs that sent a file of their own change what the tax office holds.
	if err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT FROM donation_report_steps s JOIN donation_reports o ON o.id=s.report
		WHERE o.period=$1 AND o.id<>$2 AND s.status='Übermittelt' AND s.message_ref IS NOT NULL AND s.at>$3)`, q.Period, q.Report, built).Scan(&stale); err != nil {
		return err
	}
	if stale {
		return fail("Another review run of this year was transmitted after this file was built. Build the file for FinanzOnline again before transmitting it.")
	}
	return nil
}
