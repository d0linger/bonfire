package main

import (
	"context"
	"errors"
	"strings"

	"github.com/jackc/pgx/v5"
)

// Acquire installation-wide resource locks before sealing the first audit row.
func lockBatchResources(ctx context.Context, tx pgx.Tx, ops []op) error {
	var targets, names []string
	for _, o := range ops {
		if o.Kind == "contact" || strings.HasPrefix(o.Target, "import:") {
			targets = append(targets, o.Target)
		}
		if o.Waiting {
			targets = append(targets, waitingReceiptsLock)
		}
		// The donor an assignment names is read under its lock too.
		if o.Kind == "donor-link" && o.Data.Contact != "" {
			targets = append(targets, o.Data.Contact)
		}
		if o.Kind == "contact" && o.Base == 0 && strings.TrimSpace(o.Data.Fields["distinct"]) == "" {
			names = append(names, o.Data.Label)
		}
	}
	if len(targets)+len(names) == 0 {
		return nil
	}
	_, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(id)
		FROM (
			SELECT hashtextextended(value,0) AS id FROM unnest($1::text[]) AS input(value)
			UNION
			SELECT hashtextextended(lower(trim(regexp_replace(value,'[[:space:]]+',' ','g'))),1)
			FROM unnest($2::text[]) AS input(value)
			ORDER BY id
		) AS resources`, targets, names)
	return err
}

// lockBatchPeriods takes, after the event rows and before any contact lock,
// the reporting-period lock (lockDonationPeriod) of every donation a request
// may change: a donation it saves, in its new and its stored period, the
// donation a donor assignment names, one a resolved conflict saves, and every
// donation of the workspace it closes, whose assignments start to count. A
// file for the tax office holds its period's lock until it is recorded, so
// the donations it compares stay as read.
func lockBatchPeriods(ctx context.Context, tx pgx.Tx, event string, ops []op, closing bool, resolve string) error {
	periods := []string{}
	type place struct{ Event, ID string }
	places := []place{}
	note := func(o op) {
		switch o.Kind {
		case "donation", "income":
			if isGift(o.Kind, o.Data.Label) {
				periods = append(periods, donationPeriod(o.Data))
			}
			// An income may have been called a donation until now.
			places = append(places, place{event, o.Target})
		case "donor-link":
			places = append(places, place{o.Data.Fields["workspace"], o.Data.Reference})
		}
	}
	for _, o := range ops {
		note(o)
	}
	if resolve != "" {
		var o op
		err := tx.QueryRow(ctx, "SELECT target,kind,data FROM operations WHERE id::text=$1 AND event=$2", resolve, event).Scan(&o.Target, &o.Kind, &o.Data)
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return err
		}
		note(o)
	}
	if len(periods)+len(places) == 0 && !closing {
		return nil
	}
	_, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(id) FROM (SELECT DISTINCT hashtextextended('donation-period:'||p,0) AS id FROM (
			SELECT unnest($1::text[]) AS p
			UNION ALL SELECT `+donationPeriodSQL+` FROM entries e JOIN jsonb_to_recordset($2::jsonb) x("Event" text,"ID" text)
				ON e.event::text=x."Event" AND e.id=x."ID" WHERE `+giftSQL+`
			UNION ALL SELECT `+donationPeriodSQL+` FROM entries e WHERE $4 AND e.event=$5::uuid AND `+giftSQL+`) AS periods
		ORDER BY id) AS resources`, periods, places, trimWhitespace, closing, event)
	return err
}

// lockWorkspacePeriods takes the period lock of every donation of a
// workspace, as a closing does in lockBatchPeriods.
func lockWorkspacePeriods(ctx context.Context, tx pgx.Tx, event string) error {
	return lockBatchPeriods(ctx, tx, event, nil, true, "")
}
