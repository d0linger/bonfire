package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"os/exec"
	"time"

	"github.com/jackc/pgx/v5"
)

const maxSimultaneousOriginals = 2

var originalRenderSlots = make(chan struct{}, maxSimultaneousOriginals)

// changedDocumentDetails asks for the preview and the question again: the
// organization profile changed after the question was asked.
const changedDocumentDetails = "The details of this document have changed. Check them and confirm again."

// Build the print model from the locked workspace, never from client file bytes.
func renderOriginal(ctx context.Context, tx pgx.Tx, d device, requested data, subject data, previous *int64) (data, error) {
	// The language the original is written in is the one its preview was shown
	// in; an original requested without one is German, like its letters.
	var selected struct {
		Profile, Language, Date string
		Organization            *string
	}
	if err := json.Unmarshal([]byte(requested.Note), &selected); err != nil {
		return data{}, fail("Select an approved document profile.")
	}
	if selected.Language != "en" {
		selected.Language = "de"
	}
	if selected.Date == "" {
		booked := subject.Date
		// A payment reminder is dated the day it is sent, not by its claim.
		if selected.Profile == reminderProfile {
			booked = ""
		}
		day, err := defaultOriginalDate(ctx, tx, d, booked)
		if err != nil {
			return data{}, err
		}
		selected.Date = day
	} else if err := checkOriginalDate(ctx, tx, d, selected.Date, subject.Date); err != nil {
		return data{}, err
	}
	result := requested
	if (selected.Profile == "donation_lfk_a6" || selected.Profile == "donation_confirmation_a4") && !d.Donor {
		return data{}, problem{http.StatusForbidden, "The document profile is unavailable."}
	}
	// The original names the organization profile its question showed. Profile
	// changes wait for this transaction, so the profile compared is the one
	// rendered; one changed since the question is checked and confirmed again.
	// The lock is only tried: while a change is being saved, the profile is
	// about to change, and waiting could block that change's transaction.
	if selected.Organization != nil {
		var free bool
		if err := tx.QueryRow(ctx, "SELECT pg_try_advisory_xact_lock_shared(hashtextextended('organization-profile',0))").Scan(&free); err != nil {
			return data{}, err
		}
		if !free {
			return data{}, problem{http.StatusConflict, changedDocumentDetails}
		}
		current, _, err := installationProfile(ctx, tx)
		if err != nil {
			return data{}, err
		}
		if current.Version != *selected.Organization {
			return data{}, problem{http.StatusConflict, changedDocumentDetails}
		}
	}
	select {
	case originalRenderSlots <- struct{}{}:
		defer func() { <-originalRenderSlots }()
	default:
		return data{}, problem{http.StatusServiceUnavailable, "The renderer is busy. Try again shortly."}
	}
	var workspace event
	err := tx.QueryRow(ctx, "SELECT id::text,name,starts::text,ends::text,closed,accounts,general_ledger FROM events WHERE id=$1", d.Event).
		Scan(&workspace.ID, &workspace.Name, &workspace.Starts, &workspace.Ends, &workspace.Closed, &workspace.Accounts, &workspace.General)
	if err != nil {
		return data{}, err
	}
	parent := subject.Reference
	var parentContact string
	if parent != "" {
		err = tx.QueryRow(ctx, "SELECT coalesce((SELECT data->>'Contact' FROM entries WHERE event=$1 AND id=$2 AND kind='sponsorship'),'')", d.Event, parent).Scan(&parentContact)
		if err != nil {
			return data{}, err
		}
	}
	// The organization profile is the installation's, wherever it was recorded.
	rows, err := tx.Query(ctx, `SELECT id,kind,device::text,revision,data FROM entries
		WHERE event=$1 AND (id IN ($2,$3,$4)
		  OR (kind='template' AND data->>'Reference'=$5)
		  OR (kind='payment' AND data->>'Reference' IN ($2,$3)))
		UNION ALL (`+latestProfile+`)
		UNION ALL SELECT id,'contact',device::text,revision,data FROM directory WHERE id IN ($6,$7)
		-- A reminder names its invoice: the invoice originals' number, date and
		-- archived snapshot with the payment reference printed, without their files.
		UNION ALL SELECT id,kind,device::text,revision,data-'PDF'-'DOCX' FROM entries
		WHERE event=$1 AND kind='original' AND $8 AND data->>'Reference'=$2
		ORDER BY id`, d.Event, requested.Reference, parent, subject.Wallet, selected.Profile, subject.Contact, parentContact,
		selected.Profile == reminderProfile)
	if err != nil {
		return data{}, err
	}
	printRows, err := pgx.CollectRows(rows, pgx.RowToStructByPos[row])
	if err != nil {
		return data{}, err
	}
	input, err := json.Marshal(map[string]any{
		"profile": selected.Profile, "event": workspace, "rows": printRows,
		"subject": requested.Reference, "number": requested.Number, "device": d.ID,
		"user": d.User, "previous": previous, "reason": requested.Fields["reason"], "donorAccess": d.Donor,
		"language": selected.Language, "date": selected.Date,
	})
	if err != nil {
		return data{}, err
	}
	renderCtx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	cmd := exec.CommandContext(renderCtx, "node", "--max-old-space-size=128", "render-original.cjs")
	cmd.Env = []string{"TZ=Europe/Vienna"}
	cmd.Stdin = bytes.NewReader(input)
	output, err := cmd.Output()
	if err != nil {
		log.Print("The original renderer failed: " + renderFailure(renderCtx, err))
		return data{}, problem{http.StatusServiceUnavailable, "The original renderer is unavailable. No number was issued."}
	}
	var rendered struct {
		PDF, DOCX, Note, Date, Label, Error string
	}
	if err := json.Unmarshal(output, &rendered); err != nil {
		log.Print("The original renderer failed: its answer is not valid JSON")
		return data{}, problem{http.StatusServiceUnavailable, "The original renderer returned an invalid response."}
	}
	if rendered.Error != "" {
		return data{}, fail(rendered.Error)
	}
	result.PDF, result.DOCX, result.Note, result.Date, result.Label = rendered.PDF, rendered.DOCX, rendered.Note, rendered.Date, rendered.Label
	return result, nil
}

// renderFailure says how the renderer ended. What it printed stays out of the
// log: an error of the script can quote the document's data.
func renderFailure(ctx context.Context, err error) string {
	var ended *exec.ExitError
	switch {
	case errors.Is(ctx.Err(), context.DeadlineExceeded):
		return "it did not answer in time"
	case ctx.Err() != nil:
		return "the request ended first"
	case errors.As(err, &ended):
		return ended.String()
	}
	return "it could not be started"
}

// originalDays gives today's calendar day and the date of the workspace's
// latest original up to today; an older original dated ahead, as a device's
// clock could once write, does not hold back every later one. The database
// knows the Vienna calendar day; the app image has no zone files.
func originalDays(ctx context.Context, tx pgx.Tx, d device) (today, latest string, err error) {
	err = tx.QueryRow(ctx, `WITH day AS (SELECT (now() AT TIME ZONE 'Europe/Vienna')::date::text AS today)
		SELECT today, coalesce((SELECT max(data->>'Date') FROM entries WHERE event=$1 AND kind='original' AND data->>'Date'<=today),'')
		FROM day`, d.Event).Scan(&today, &latest)
	return today, latest, err
}

// defaultOriginalDate dates an original for which no day was chosen like its
// booking, within the same bounds as a chosen day.
func defaultOriginalDate(ctx context.Context, tx pgx.Tx, d device, booking string) (string, error) {
	today, latest, err := originalDays(ctx, tx, d)
	if err != nil {
		return "", err
	}
	day := booking
	if _, err := time.Parse(time.DateOnly, day); err != nil || day > today {
		day = today
	}
	return max(day, latest), nil
}

// checkOriginalDate accepts a calendar day chosen for an original that is not
// in the future, not before the latest original of the workspace, so that
// numbers and dates rise together, and not before its booking where that
// booking's day has come.
func checkOriginalDate(ctx context.Context, tx pgx.Tx, d device, day, booking string) error {
	if _, err := time.Parse(time.DateOnly, day); err != nil {
		return fail("Enter the document date as a calendar day.")
	}
	today, latest, err := originalDays(ctx, tx, d)
	if err != nil {
		return err
	}
	if day > today {
		return fail("The document date cannot be in the future.")
	}
	if day < latest {
		return fail("The document date cannot be earlier than the latest issued original.")
	}
	if _, err := time.Parse(time.DateOnly, booking); err == nil && booking <= today && day < booking {
		return fail("The document date cannot be earlier than its booking.")
	}
	return nil
}
