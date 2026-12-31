package main

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

// donationsDue is what the report on the donations of a calendar year still
// lacks. The tax office expects it by the end of February of the next year,
// each donation with its donor's first name, last name and date of birth.
type donationsDue struct {
	// Year is the year reported on, Until the last day to do so.
	Year, Until string
	// Of Total donations, Ready hold all their donor's details, and Settled
	// are left out on purpose: anonymous ones and those not to be reported.
	Total, Ready, Settled int
	// Open says of each other one what it is booked as. That text may name the
	// donor with a date of birth; the page reads it. It is empty for one that
	// lacks something else.
	Open []string
	// Ledger is the general cashbook to complete them in, FiscalYear its year.
	Ledger, FiscalYear string
}

// donationsDue tells an account that keeps the books what is left to do for
// last year's report. It needs no donor access: it counts, and gives the texts
// of bookings such an account sees in their workspaces anyway.
func (a *app) donationsDue(ctx context.Context, _ http.ResponseWriter, r *http.Request) (any, error) {
	_, role, err := a.auth(ctx, r)
	if err != nil {
		return nil, err
	}
	if !keepsBooks(role) {
		return nil, problem{http.StatusForbidden, "Write access is required for reporting data."}
	}
	tx, err := a.db.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	return donationsDueOf(ctx, tx, time.Now().In(viennaZone()).Year()-1)
}

// donationsDueOf gives nil when nothing is left to do: no donation is to be
// reported, or a review run of a general cashbook, which holds the donations
// of every workspace, was transmitted.
func donationsDueOf(ctx context.Context, tx pgx.Tx, year int) (*donationsDue, error) {
	due := donationsDue{Year: strconv.Itoa(year), Until: time.Date(year+1, time.March, 0, 0, 0, 0, 0, time.UTC).Format(time.DateOnly), Open: []string{}}
	// A donation is completed in its own cashbook while that is open, so the
	// open one with most of them comes first, then the latest.
	err := tx.QueryRow(ctx, `SELECT g.id::text,coalesce(g.fiscal_year::text,'') FROM events g WHERE g.general_ledger
		AND NOT EXISTS(SELECT FROM donation_reports r JOIN events l ON l.id=r.event AND l.general_ledger
			JOIN donation_report_steps s ON s.report=r.id AND s.status='Übermittelt'
			WHERE r.period=$1 AND convert_from(r.payload,'UTF8')::jsonb->>'Format'='BONFIRE-Spendenpruefung/2')
		ORDER BY g.closed,(SELECT count(*) FROM entries e WHERE e.event=g.id AND e.kind='donation'
			AND `+strings.ReplaceAll(donationPeriodSQL, "$3", "$2")+`=$1) DESC,g.starts DESC,g.id LIMIT 1`, due.Year, trimWhitespace).Scan(&due.Ledger, &due.FiscalYear)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	details := []donationDetail{}
	found, err := donationsOf(ctx, tx, due.Ledger, due.Year, false, &details)
	if err != nil {
		return nil, err
	}
	texts := map[[2]string]string{}
	for _, x := range details {
		texts[[2]string{x.ArbeitsbereichID, x.Vorgang}] = x.Bezeichnung
	}
	due.Total, due.Ready = len(found.Spenden)+len(found.Ausgeschlossen), len(found.Spenden)
	for _, x := range found.Ausgeschlossen {
		switch x.Grund {
		case "Anonym", notReported:
			due.Settled++
		case incompleteDonor:
			due.Open = append(due.Open, texts[[2]string{x.ArbeitsbereichID, x.Vorgang}])
		default:
			due.Open = append(due.Open, "")
		}
	}
	if due.Settled == due.Total {
		return nil, nil
	}
	return &due, nil
}
