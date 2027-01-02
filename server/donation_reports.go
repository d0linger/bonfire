package main

import (
	"cmp"
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"slices"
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

// giftSQL tells whether a booking e counts as a donation: one booked as a
// donation, or an income whose description calls it one. The tax office asks
// who gave the money, not under which type the cashbook has it, and the type
// of a booking never changes, least of all in a closed year. Its donor is
// named as a donation's is, and one nobody gave, as a blood donation's rent,
// is noted as not to be reported. A dispenser ("Spender") is none at all, nor is
// what BONFIRE books itself, which its reference says: the cash an event hands
// over and the takings of its wallets, whatever these are called.
// isGift says the same of a booking not stored yet, and isGift in
// web/domain.js to the page.
const giftSQL = `(e.kind='donation' OR e.kind='income' AND e.data->>'Label' ~* 'spende([^r]|$)'
 AND coalesce(e.data->>'Reference','') NOT IN ('event-handover','wallet-settlement','wallet-settlement-total'))`

var calledGift = regexp.MustCompile(`(?i)spende([^r]|$)`)

func isGift(kind string, v data) bool {
	return kind == "donation" || kind == "income" && calledGift.MatchString(v.Label) &&
		v.Reference != "event-handover" && v.Reference != "wallet-settlement" && v.Reference != "wallet-settlement-total"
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

// donationDetail says how a donation of a review is booked and where, for one
// the reviewing workspace does not hold itself, and what one left out lacks.
// It goes beside the snapshot, never into it: an approval binds to the
// snapshot's digest, which stays the same.
type donationDetail struct {
	Vorgang, ArbeitsbereichID, Datum, Bezeichnung, Geschaeftsjahr string
	Revision, BetragCent                                          int64
	Kassenbuch, Abgeschlossen, OhneKontakt                        bool
	// Einnahme: booked as an income that its description calls a donation.
	Einnahme bool `json:",omitempty"`
	// Vermerk: why it is not to be reported, for one so decided.
	Vermerk string `json:",omitempty"`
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

// notReported is the status of an assignment that names no donor: someone
// decided that the donation is not to be reported, as for a company's. Its
// note says why. It counts for the revision of the donation it was made for,
// whether that one's workspace is closed or not: a correction of the donation
// asks for the decision anew.
const notReported = "Nicht zu melden"

// donationWithheld is that note for a donation e of the workspace w, or empty.
const donationWithheld = `coalesce((SELECT l.data->>'Note' FROM entries l JOIN events g ON g.id=l.event AND g.general_ledger
 WHERE l.kind='donor-link' AND l.data->>'Reference'=e.id AND l.data->'Fields'->>'workspace'=w.id::text
 AND l.data->'Fields'->>'revision'=e.revision::text AND l.data->>'Status'='` + notReported + `' ORDER BY l.event LIMIT 1),'')`

// checkDonorLink admits what a general cashbook notes beside a donation, with
// donor access and a reason: the donor of one in a closed workspace, a contact
// that exists; or for any donation that it is not to be reported, or that this
// is taken back ("Offen"). The donation itself stays as it is; the review reads
// the note beside it.
func checkDonorLink(ctx context.Context, tx pgx.Tx, d device, o op) error {
	if !d.Donor {
		return problem{403, "Unlock the reporting data to assign a donor."}
	}
	space, donor := o.Data.Fields["workspace"], o.Data.Contact != ""
	named := donor && o.Data.Status == "" || !donor && (o.Data.Status == notReported || o.Data.Status == "Offen" && o.Base > 0)
	if !idPattern.MatchString(space) || o.Data.Reference == "" || o.Target != donorLinkKey(space, o.Data.Reference) || !named || short(o.Data.Note, 3) {
		return fail("Select the donation and the donor, and give a reason.")
	}
	// The label is read without donor access: it names no donation or donor.
	if o.Data.Label != "Donor assignment" {
		return fail("A donor assignment is labelled Donor assignment.")
	}
	// The donation's period was locked before (lockBatchPeriods): a closing,
	// reopening or correction of it waits until the assignment is saved.
	var general, closed bool
	var revision int64
	err := tx.QueryRow(ctx, `SELECT (SELECT general_ledger FROM events WHERE id=$1),w.closed,e.revision FROM entries e JOIN events w ON w.id=e.event
 WHERE e.event=$2::uuid AND e.id=$3 AND `+giftSQL, d.Event, space, o.Data.Reference).Scan(&general, &closed, &revision)
	if errors.Is(err, pgx.ErrNoRows) {
		return problem{409, "This donation is no longer available."}
	}
	if err != nil {
		return err
	}
	// A change that moved the donation to another period while this request
	// waited leaves that period unlocked: it is taken now without waiting, or
	// the assignment is refused while a file for the tax office holds it.
	var held bool
	if err = tx.QueryRow(ctx, `SELECT pg_try_advisory_xact_lock(hashtextextended('donation-period:'||`+donationPeriodSQL+`,0))
		FROM entries e WHERE e.event=$1::uuid AND e.id=$2 AND `+giftSQL, space, o.Data.Reference, trimWhitespace).Scan(&held); err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return err
	}
	if err == nil && !held {
		return problem{409, "The donation's reporting period is being filed now. Assign the donor again in a moment."}
	}
	if !general {
		return fail("Assign donors in an open general cashbook.")
	}
	if !closed && donor {
		return fail("Correct the donation in its own workspace, which is open.")
	}
	if o.Data.Fields["revision"] != strconv.FormatInt(revision, 10) {
		return problem{409, "The donation has changed since the review was loaded. Load the review again."}
	}
	known := !donor
	if donor {
		if err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT FROM directory WHERE id=$1)", o.Data.Contact).Scan(&known); err != nil {
			return err
		}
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

// donationPeriodSQL is donationPeriod for a stored donation e, with $3 the
// characters trimmed (trimWhitespace).
const donationPeriodSQL = `coalesce(nullif(btrim(e.data->'Fields'->>'reporting',$3),''),left(e.data->>'Date',4))`

// donationSnapshotRead builds the snapshot; with details given, it also
// lists how each donation is booked, read in the same query, so what is shown
// beside the snapshot describes the state the snapshot saw. An anonymous
// donation is named by its identifier and reason alone.
func donationSnapshotRead(ctx context.Context, tx pgx.Tx, event, period string, legacy bool, details *[]donationDetail) ([]byte, string, error) {
	snapshot, err := donationsOf(ctx, tx, event, period, legacy, details)
	if err != nil {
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

// donationsOf reads the donations of a reporting period for a snapshot. Format
// 1 knew those booked as donations alone.
func donationsOf(ctx context.Context, tx pgx.Tx, event, period string, legacy bool, details *[]donationDetail) (donationSnapshot, error) {
	snapshot := donationSnapshot{"BONFIRE-Spendenpruefung/2", event, period, []donationLine{}, []excludedDonation{}, 0}
	rows, err := tx.Query(ctx, `SELECT e.id,e.revision,e.data->>'Date',(e.data->>'Amount')::bigint,
 coalesce(e.data->>'Status',''),`+donationContact+`,w.name,w.id::text,coalesce(c.data->'Fields'->>'given',''),coalesce(c.data->'Fields'->>'family',''),
 coalesce(c.data->'Fields'->>'birth',''),coalesce(c.data->'Fields'->>'zip',''),coalesce(c.data->'Fields'->>'town',''),coalesce(c.data->'Fields'->>'vbpk',''),
 coalesce(e.data->>'Label',''),coalesce(y.name,''),w.general_ledger,w.closed,e.kind='income',`+donationWithheld+`
 FROM entries e JOIN events w ON w.id=e.event LEFT JOIN fiscal_years y ON y.id=w.fiscal_year LEFT JOIN directory c ON c.id=`+donationContact+`
 WHERE (e.event=$1 OR NOT $4 AND (SELECT general_ledger FROM events WHERE id=$1)) AND `+giftSQL+` AND (e.kind='donation' OR NOT $4)
 AND `+donationPeriodSQL+`=$2 ORDER BY e.id,e.event`, event, period, trimWhitespace, legacy)
	if err != nil {
		return snapshot, err
	}
	defer rows.Close()
	for rows.Next() {
		var line donationLine
		var status string
		var detail donationDetail
		p := &line.Person
		if err = rows.Scan(&line.Vorgang, &line.Revision, &line.Datum, &line.BetragCent, &status, &line.Kontakt, &line.Arbeitsbereich, &line.ArbeitsbereichID,
			&p.Vorname, &p.Nachname, &p.Geburtsdatum, &p.PLZ, &p.Ort, &p.VBPK, &detail.Bezeichnung, &detail.Geschaeftsjahr, &detail.Kassenbuch, &detail.Abgeschlossen, &detail.Einnahme, &detail.Vermerk); err != nil {
			return snapshot, err
		}
		reason := ""
		switch {
		case status == "Anonym":
			reason = "Anonym"
		case detail.Vermerk != "":
			reason = notReported
		case strings.TrimSpace(p.Vorname) == "" || strings.TrimSpace(p.Nachname) == "" || !date(p.Geburtsdatum) || p.Geburtsdatum > line.Datum:
			reason = incompleteDonor
		case line.BetragCent <= 0:
			reason = "Betrag prüfen"
		}
		if details != nil && reason != "Anonym" {
			detail.Vorgang, detail.ArbeitsbereichID, detail.Datum, detail.Revision = line.Vorgang, line.ArbeitsbereichID, line.Datum, line.Revision
			detail.BetragCent, detail.OhneKontakt = line.BetragCent, strings.TrimSpace(line.Kontakt) == ""
			*details = append(*details, detail)
		}
		if reason != "" {
			x := excludedDonation{Vorgang: line.Vorgang, Grund: reason, ArbeitsbereichID: line.ArbeitsbereichID}
			if reason == incompleteDonor {
				x.Kontakt = line.Kontakt
			}
			snapshot.Ausgeschlossen = append(snapshot.Ausgeschlossen, x)
			continue
		}
		snapshot.Spenden = append(snapshot.Spenden, line)
		snapshot.SummeCent += line.BetragCent
	}
	if err = rows.Err(); err != nil {
		return snapshot, err
	}
	if details != nil {
		slices.SortFunc(*details, func(a, b donationDetail) int {
			return cmp.Or(cmp.Compare(a.Datum, b.Datum), cmp.Compare(a.Vorgang, b.Vorgang), cmp.Compare(a.ArbeitsbereichID, b.ArbeitsbereichID))
		})
	}
	return snapshot, nil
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
	q.Reason = trimmed(q.Reason)
	if len(q.Period) > 100 {
		// Legacy periods remain accessible only within the event that owns them.
		var exists bool
		err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT FROM entries e WHERE e.event=$1 AND `+giftSQL+` AND btrim(e.data->'Fields'->>'reporting',$3)=$2)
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
		details := []donationDetail{}
		raw, digest, err := donationSnapshotRead(ctx, tx, d.Event, q.Period, false, &details)
		if err != nil {
			return nil, err
		}
		if err = audit(ctx, tx, d.Event, d.User, "Spendenprüfliste eingesehen", d.ID); err != nil {
			return nil, err
		}
		return map[string]any{"daten": json.RawMessage(raw), "sha256": digest, "details": details}, tx.Commit(ctx)
	}
	if !idPattern.MatchString(q.Report) {
		return nil, fail("Select a review run.")
	}
	// A general cashbook's run reads donations of workspaces this request
	// holds no lock on: every write that changes one of them waits for the
	// same lock of the period (lockBatchPeriods, entryChangeAllowed).
	if err = lockDonationPeriod(ctx, tx, q.Period); err != nil {
		return nil, err
	}
	if q.Action != "Datei" && q.Action != "FinanzOnline" {
		if !idPattern.MatchString(q.Request) || short(q.Reason, 5) || chars(q.Reason) > 500 {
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
		if err = assignmentRests(ctx, tx, d.Event, q.Period); err != nil {
			return nil, err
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
		if err = assignmentRests(ctx, tx, d.Event, q.Period); err != nil {
			return nil, err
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
