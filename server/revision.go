package main

import (
	"context"
	"fmt"
	"github.com/jackc/pgx/v5"
	"strconv"
	"strings"
)

// archiveKey names an original by its booking and series: the confirmation
// and the payment reminder are numbered beside the invoice or receipt.
func archiveKey(v data) string {
	key := v.Reference
	if series := v.Fields["series"]; series == "confirmation" || series == "reminder" {
		key += ":" + series
		// A reminder sent again after the one before is a round of its own.
		if series == "reminder" && v.Fields["round"] != "" {
			key += ":" + v.Fields["round"]
		}
	}
	if v.Fields["previous"] != "" {
		return key + ":after:" + v.Fields["previous"]
	}
	return key
}
func predecessor(ctx context.Context, tx pgx.Tx, d device, v data) (*int64, bool, error) {
	text := v.Fields["previous"]
	if text == "" {
		return nil, true, nil
	}
	number, err := strconv.ParseInt(text, 10, 64)
	if err != nil || number < 1 || strconv.FormatInt(number, 10) != text || len(strings.TrimSpace(v.Fields["reason"])) < 3 {
		return nil, false, fail("Enter the preceding document number and a reason for the correction.")
	}
	// A reminder's correction stays in the round of the reminder it corrects:
	// the one it names is that round's or a correction of it. Only the latest
	// round is corrected; once the next one is issued, it is the one in force.
	// checkReminderRound has read the round already.
	round, next := "", ""
	if v.Fields["series"] == "reminder" {
		round = v.Reference + ":reminder"
		n := 1
		if v.Fields["round"] != "" {
			round += ":" + v.Fields["round"]
			n, _ = strconv.Atoi(v.Fields["round"])
		}
		next = v.Reference + ":reminder:" + strconv.Itoa(n+1)
	}
	// Online anyone who keeps the books corrects an original; an offline
	// device only its own, as it issues only for its own bookings.
	issuer := d.ID
	if d.Online {
		issuer = ""
	}
	var matches bool
	err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM originals o WHERE o.event=$1 AND o.number=$2 AND ($3='' OR o.device::text=$3) AND coalesce(o.snapshot->>'subject',o.subject)=$4 AND o.snapshot->>'profile'=($5::jsonb->>'profile')
 AND ($6='' OR o.subject=$6 OR starts_with(o.subject,$6||':after:')) AND NOT EXISTS(SELECT 1 FROM originals c WHERE c.previous_number=o.number))
 AND ($7='' OR NOT EXISTS(SELECT 1 FROM originals h WHERE h.event=$1 AND h.subject=$7))`, d.Event, number, issuer, v.Reference, v.Note, round, next).Scan(&matches)
	return &number, matches, err
}
func digestHex(bytes []byte) string { return fmt.Sprintf("%x", hash(string(bytes))) }

// checkReminderRound lets a payment reminder be sent again as the next round
// only after the round before it was issued; a round is no other original's.
func checkReminderRound(ctx context.Context, tx pgx.Tx, d device, v data) error {
	round := v.Fields["round"]
	if round == "" {
		return nil
	}
	n, err := strconv.Atoi(round)
	if v.Fields["series"] != "reminder" || err != nil || n < 2 || n > 99 || strconv.Itoa(n) != round {
		return fail("A reminder round follows the reminder before it.")
	}
	before := v.Reference + ":reminder"
	if n > 2 {
		before += ":" + strconv.Itoa(n-1)
	}
	var sent bool
	if err := tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM originals WHERE event=$1 AND subject=$2)", d.Event, before).Scan(&sent); err != nil {
		return err
	}
	if !sent {
		return fail("A reminder round follows the reminder before it.")
	}
	return nil
}
