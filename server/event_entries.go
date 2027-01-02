package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"slices"
	"strings"

	"github.com/jackc/pgx/v5"
)

type eventEntryChoice struct {
	ID, Kind, Label, Date    string
	Revision                 int64
	Amount                   *int64
	Wallet, Bar, Account, To string
	Movable, Removable       bool
	// Approved marks a released item price, which stays with its price version.
	Approved bool
	// Receipts go with their booking and have no line of their own.
	Receipts []struct {
		Target   string
		Revision int64
	}
}

func (a *app) eventInventory(ctx context.Context, w http.ResponseWriter, r *http.Request) (any, error) {
	_, role, err := a.auth(ctx, r)
	if err != nil {
		return nil, err
	}
	if !keepsBooks(role) {
		return nil, problem{403, "Write access is required."}
	}
	id := r.URL.Query().Get("event")
	if !idPattern.MatchString(id) {
		return nil, fail("Select a workspace.")
	}
	rows, err := a.db.Query(ctx, `WITH receipts AS MATERIALIZED (`+bookingReceipts+`)
		SELECT j.id,j.kind,j.data->>'Label',j.data->>'Date',j.revision,(j.data->>'Amount')::bigint,
		coalesce(j.data->>'Wallet',''),coalesce(j.data->>'Bar',''),coalesce(j.data->>'Account',''),coalesce(j.data->>'To',''),
		j.kind=ANY($2) AND NOT EXISTS(SELECT FROM event_catalog_wallets w WHERE w.event=j.event AND w.local_id=j.id), j.kind=ANY($3),
		j.kind='price' AND coalesce(j.data->>'Status','')='Freigegeben',
		coalesce((SELECT jsonb_agg(jsonb_build_object('Target',r.id,'Revision',r.revision) ORDER BY r.id) FROM receipts r WHERE r.booking=j.id),'[]')
		FROM entries j JOIN events e ON e.id=j.event WHERE j.event=$1 AND NOT EXISTS(SELECT FROM receipts r WHERE r.id=j.id)
		ORDER BY j.data->>'Date',j.data->>'Label',j.id`, id, portableKinds, removableKinds, bookingKinds)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[eventEntryChoice])
}

type eventEntryChange struct {
	Event, Target, Request, Action, Destination, Reason string
	Account, Wallet, Bar, To                            string
	Revision                                            int64
	// With lists entries that go with the target in the same transaction, all
	// or none: a wallet's counts and change top-ups when it is removed, a
	// booking's receipts wherever it goes. Left out when empty, so a request
	// without them keeps its digest.
	With []entryRemoval `json:",omitempty"`
}

// walletOwnKinds are the entries a wallet's removal takes with it; bookings
// on the wallet are moved or deleted on their own first.
var walletOwnKinds = []string{"count", "plan", "supply"}

// bookingKinds are the entries of a booking list: their receipts go with them,
// and deleted they can be entered again (removed_bookings.go).
var bookingKinds = append(slices.Clone(journalKinds), "bill", "sponsorship", "outlay")

// bookingReceipts are the receipts of the workspace $1 that belong to one of
// its bookings, whose kinds are $4.
const bookingReceipts = `SELECT r.id,r.revision,b.id AS booking FROM entries r
	JOIN entries b ON b.event=r.event AND b.id=r.attachment_metadata->>'Reference' AND b.kind=ANY($4)
	WHERE r.event=$1 AND r.kind='attachment'`

type entryRemoval struct {
	Target, Request string
	Revision        int64
}

// goesWith tells whether an entry goes together with the target: a wallet's
// own entries when it is removed, or a booking's receipts. A receipt never
// goes without its booking.
func goesWith(target, kind string, item row, moving bool) bool {
	if kind == "wallet" {
		return !moving && item.Data.Wallet == target && slices.Contains(walletOwnKinds, item.Kind)
	}
	return slices.Contains(bookingKinds, kind) && item.Kind == "attachment" && item.Data.Reference == target
}

// removeWith removes an entry that goes with the request's target, under the
// same checks as the target itself, and advances the actor's sequence. It
// gives what the entry held, which a move enters again in its destination.
func removeWith(ctx context.Context, tx pgx.Tx, source *device, target, kind string, item entryRemoval, reason string, moving bool) (data, error) {
	var current row
	err := tx.QueryRow(ctx, "SELECT id,kind,device::text,revision,data FROM entries WHERE event=$1 AND id=$2", source.Event, item.Target).Scan(&current.ID, &current.Kind, &current.Device, &current.Revision, &current.Data)
	if errors.Is(err, pgx.ErrNoRows) || err == nil && current.Revision != item.Revision {
		return data{}, problem{409, "This entry has changed or been removed. Reopen the list."}
	}
	if err != nil {
		return data{}, err
	}
	if !goesWith(target, kind, current, moving) {
		return data{}, problem{409, "Only a wallet's own entries or a booking's receipts are removed with it."}
	}
	allowed := entryChangeAllowed
	if current.Kind == "attachment" {
		allowed = entryUnbound
	}
	if err = allowed(ctx, tx, *source, current, false); err != nil {
		return data{}, err
	}
	if moving && current.Kind == "attachment" && current.Data.File == "" {
		return data{}, problem{409, fileMissing}
	}
	action := "Eintrag entfernt"
	switch {
	case moving:
		action = "Eintrag umgebucht"
	case slices.Contains(journalKinds, current.Kind):
		action = "Buchung storniert"
	}
	if _, err = tx.Exec(ctx, "SELECT set_config('bonfire.device',$1,true)", source.ID); err != nil {
		return data{}, err
	}
	if slices.Contains(journalKinds, current.Kind) {
		if _, err = tx.Exec(ctx, `INSERT INTO journal_history(event,target,operation,revision,direction,kind,data,actor)
		SELECT event,id,$3,revision,-1,kind,data,$4 FROM entries WHERE event=$1 AND id=$2`, source.Event, item.Target, item.Request, source.User); err != nil {
			return data{}, err
		}
	}
	raw, err := json.Marshal(item)
	if err != nil {
		return data{}, err
	}
	if _, err = tx.Exec(ctx, `INSERT INTO operations(id,event,device,seq,digest,target,base,kind,data,outcome) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, item.Request, source.Event, source.ID, source.Last+1, hash(string(raw)), item.Target, current.Revision, current.Kind, current.Data, action); err != nil {
		return data{}, err
	}
	if _, err = tx.Exec(ctx, "INSERT INTO entry_removals(event,target,operation,cash_order,went_with) SELECT event,id,$3,cash_order,$4 FROM entries WHERE event=$1 AND id=$2", source.Event, item.Target, item.Request, target); err != nil {
		return data{}, err
	}
	source.Last++
	return current.Data, auditDecision(ctx, tx, source.Event, source.User, action+" · "+auditWithheld, item.Request, reason)
}

// attachReceipts enters the receipts a booking had for the one that took its
// place, in their order.
func attachReceipts(ctx context.Context, tx pgx.Tx, d *device, booking string, receipts []data) error {
	for _, receipt := range receipts {
		receipt.Reference = booking
		if err := accept(ctx, tx, d, op{ID: uuid(), Target: uuid(), Kind: "attachment", Data: receipt}); err != nil {
			return err
		}
	}
	return nil
}

// withValid tells whether the entries that go with the target are well formed:
// each named once with its own request.
func withValid(q eventEntryChange) bool {
	if len(q.With) > 1000 {
		return false
	}
	seen := map[string]bool{q.Target: true, "request:" + q.Request: true}
	for _, item := range q.With {
		if !key.MatchString(item.Target) || !idPattern.MatchString(item.Request) || item.Revision < 1 ||
			seen[item.Target] || seen["request:"+item.Request] {
			return false
		}
		seen[item.Target], seen["request:"+item.Request] = true, true
	}
	return true
}

var portableKinds = strings.Fields("bill income expense refund deposit deposit-return donation presale transfer outlay sponsorship bar wallet shift account price")
var removableKinds = append(slices.Clone(portableKinds), strings.Fields("payment reimbursement opening actual plan count reserve supply skim return period")...)

func entryChangeAllowed(ctx context.Context, tx pgx.Tx, source device, current row, moving bool) error {
	v := current.Data
	if !slices.Contains(removableKinds, current.Kind) || moving && !slices.Contains(portableKinds, current.Kind) ||
		strings.HasPrefix(current.ID, "import:") || current.ID == "settlement:"+v.Wallet || current.ID == pooledSettlement || v.Fields["previous"] != "" {
		return problem{409, "This entry belongs to a dedicated workflow. Use that workflow to preserve the history of documents, transfers and settlements."}
	}
	return entryUnbound(ctx, tx, source, current, moving)
}

// entryUnbound refuses a change to an entry something else rests on: an
// approved period, a settlement, a review, a document or another entry.
func entryUnbound(ctx context.Context, tx pgx.Tx, source device, current row, moving bool) error {
	v, gift := current.Data, isGift(current.Kind, current.Data.Label)
	if gift {
		if err := lockDonationPeriod(ctx, tx, donationPeriod(v)); err != nil {
			return err
		}
	}
	// An invoice stays in its workspace, so the expense paying it stays too.
	if moving && v.Fields["bill"] != "" {
		return problem{409, "This expense pays an incoming invoice of this workspace. Remove the invoice from it first."}
	}
	if current.Kind == "price" && v.Status == "Freigegeben" {
		return problem{409, "An approved item price remains linked to its price version. Set it back to Draft with Edit on the Prices page first."}
	}
	frozen, err := protectedPeriod(ctx, tx, source, op{Target: current.ID, Data: v})
	if err != nil {
		return err
	}
	if frozen {
		return problem{409, inApprovedPeriod}
	}
	till, together := settledTill(current)
	var blocker string
	err = tx.QueryRow(ctx, `SELECT CASE
		WHEN EXISTS(SELECT FROM wallet_receipt_links WHERE source_event=$1 AND receipt=$2 AND amount>0) THEN 'Release the wallet allocation before moving or removing this receipt.'
		WHEN $4='count' AND EXISTS(SELECT FROM wallet_receipt_links WHERE event=$1 AND amount>0 AND (wallet=$3 OR wallet='')) THEN 'Release the receipt allocation before removing a settlement count.'
		WHEN EXISTS(SELECT FROM operations WHERE event=$1 AND outcome='Konflikt') THEN 'Resolve open conflicts for this event first.'
		WHEN EXISTS(SELECT FROM devices WHERE event=$1 AND NOT online_actor AND NOT sealed) THEN 'Complete entry on all prepared devices first.'
		WHEN EXISTS(SELECT FROM originals WHERE event=$1 AND (subject=$2 OR snapshot->>'subject'=$2))
		  OR EXISTS(SELECT FROM (SELECT coalesce(attachment_metadata,data) AS data FROM entries WHERE event=$1 AND id<>$2 AND kind<>'donor-link') other
			-- What the donation report notes beside a donation does not hold it.
			WHERE $2 IN (data->>'Bar',data->>'Wallet',data->>'Account',data->>'To',data->>'Reference',data->'Fields'->>'sale',data->'Fields'->>'bill') OR data->'Allocations' ? $2)
		  THEN 'Other entries or original documents reference this entry. Review the linked records first.'
		WHEN EXISTS(SELECT FROM fire_account_links WHERE event=$1 AND local_id=$2) THEN 'This account is linked to a fire brigade account.'
		WHEN $6 AND EXISTS(SELECT FROM event_catalog_wallets WHERE event=$1 AND local_id=$2) THEN 'Add this physical wallet from the catalogue in the destination event.'
		WHEN $7<>'' AND EXISTS(SELECT FROM entries WHERE event=$1 AND id='settlement:' || $7) THEN 'This wallet has already been settled.'
		WHEN ($8 OR $4='count' OR EXISTS(SELECT FROM entries WHERE event=$1 AND id=$7 AND kind='wallet')) AND EXISTS(SELECT FROM entries WHERE event=$1 AND id='settlement-total') THEN 'The wallets have been settled together.'
		WHEN $4='period' AND EXISTS(SELECT FROM period_closures WHERE period_id=$2) THEN 'A closing record already exists for this period.'
		WHEN $9 AND EXISTS(SELECT FROM donation_reports r JOIN events g ON g.id=r.event WHERE (r.event=$1 OR g.general_ledger AND convert_from(r.payload,'UTF8')::jsonb->>'Format'='BONFIRE-Spendenpruefung/2') AND r.period=$5) THEN 'A donation review already exists for this reporting period.'
		ELSE '' END`, source.Event, current.ID, v.Wallet, current.Kind, donationPeriod(v), moving, till, together, gift).Scan(&blocker)
	if err != nil {
		return err
	}
	if blocker != "" {
		return problem{409, blocker}
	}
	return nil
}

// The note a correction of one's own booking carries when no reason was typed.
const ownCorrectionNote = "Eigene Buchung berichtigt"

// The one of a correction that was taken over from a conflict without a note.
const conflictNote = "Konflikt übernommen"

// ownOpenBooking tells whether a booking may be corrected without a typed
// reason: under the same limit as its deletion, a booking of the user's own in
// the open general cashbook of an open fiscal year, not assigned to an event,
// with no original issued for it, nothing referring to it and its period open.
func ownOpenBooking(ctx context.Context, tx pgx.Tx, d device, id string) (bool, error) {
	var current row
	var general, own, assigned, yearClosed bool
	err := tx.QueryRow(ctx, `SELECT j.id,j.kind,coalesce(j.device::text,''),j.revision,j.data,e.general_ledger,
		EXISTS(SELECT FROM devices v WHERE v.id=j.device AND v.username=$3),
		EXISTS(SELECT FROM event_bookings b WHERE b.ledger=e.id AND b.entry=j.id),
		coalesce((SELECT y.closed FROM fiscal_years y WHERE y.id=e.fiscal_year),true)
		FROM entries j JOIN events e ON e.id=j.event WHERE j.event=$1 AND j.id=$2`, d.Event, id, d.User).Scan(
		&current.ID, &current.Kind, &current.Device, &current.Revision, &current.Data, &general, &own, &assigned, &yearClosed)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	if d.Closed || !general || !own || assigned || yearClosed || !slices.Contains(journalKinds, current.Kind) {
		return false, nil
	}
	if err = entryChangeAllowed(ctx, tx, d, current, false); err != nil {
		var refused problem
		if errors.As(err, &refused) {
			return false, nil
		}
		return false, err
	}
	return true, nil
}

func donationPeriod(v data) string {
	if period := strings.TrimSpace(v.Fields["reporting"]); period != "" {
		return period
	}
	// As donationPeriodSQL reads a stored donation.
	return v.Date[:min(4, len(v.Date))]
}

func (a *app) changeEventEntry(ctx context.Context, w http.ResponseWriter, r *http.Request) (any, error) {
	_, role, err := a.auth(ctx, r)
	if err != nil {
		return nil, err
	}
	if !keepsBooks(role) {
		return nil, problem{403, "Write access is required."}
	}
	var q eventEntryChange
	if err = read(r, &q); err != nil {
		return nil, err
	}
	q.Reason = trimmed(q.Reason)
	moving := q.Action == "move"
	if !idPattern.MatchString(q.Event) || !idPattern.MatchString(q.Request) || !key.MatchString(q.Target) || q.Revision < 1 ||
		short(q.Reason, 3) || chars(q.Reason) > 500 || (!moving && q.Action != "remove") ||
		(moving && (!idPattern.MatchString(q.Destination) || q.Destination == q.Event)) || (!moving && q.Destination != "") || !withValid(q) {
		return nil, fail("Select the transaction and destination and enter a reason (3–500 characters).")
	}
	tx, err := a.db.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	if _, err = tx.Exec(ctx, "SELECT pg_advisory_xact_lock_shared(751025)"); err != nil {
		return nil, err
	}
	ids := []string{q.Event}
	if moving {
		ids = append(ids, q.Destination)
	}
	// Both directions take the same event locks before creating an online actor.
	rows, err := tx.Query(ctx, `SELECT id::text,name,starts::text,ends::text,closed,accounts,general_ledger,coalesce(fiscal_year::text,'') FROM events WHERE id::text=ANY($1) ORDER BY id FOR UPDATE`, ids)
	if err != nil {
		return nil, err
	}
	spaces, err := pgx.CollectRows(rows, pgx.RowToStructByPos[event])
	if err != nil {
		return nil, err
	}
	if len(spaces) != len(ids) {
		return nil, problem{409, "A selected workspace is no longer available."}
	}
	source, err := lockOnlineEvent(ctx, tx, r, q.Event)
	if err != nil {
		return nil, err
	}
	if !keepsBooks(source.Role) {
		return nil, problem{403, "Write access is required."}
	}
	raw, err := json.Marshal(q)
	if err != nil {
		return nil, err
	}
	digest := hash(string(raw))
	var prior []byte
	err = tx.QueryRow(ctx, "SELECT digest FROM operations WHERE id=$1 AND event=$2 AND device=$3", q.Request, q.Event, source.ID).Scan(&prior)
	if err == nil {
		if !bytes.Equal(prior, digest) {
			return nil, problem{409, "This request was already processed with different details."}
		}
		return true, nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return nil, err
	}
	year := spaces[0].Year
	// In the open general cashbook anyone who keeps the books removes a
	// booking with a reason, or moves it into an event of the same year.
	ledgerBooking := false
	for _, e := range spaces {
		if e.Closed {
			return nil, problem{409, "Entries can only be removed from open events."}
		}
		if e.ID == q.Event && e.General {
			ledgerBooking = true
		}
		if moving && (year == "" || e.Year != year) {
			return nil, problem{409, "The destination must be in the same fiscal year."}
		}
	}
	// What goes with the target is removed first, so the target's own check
	// sees nothing left that refers to it.
	var receipts []data
	if len(q.With) > 0 {
		var kind string
		err = tx.QueryRow(ctx, "SELECT kind FROM entries WHERE event=$1 AND id=$2", q.Event, q.Target).Scan(&kind)
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return nil, err
		}
		// A cashbook has no wallets of its own to remove.
		if ledgerBooking && kind == "wallet" {
			return nil, problem{409, "Only bookings can be deleted from or moved out of the cashbook."}
		}
		for _, item := range q.With {
			held, err := removeWith(ctx, tx, &source, q.Target, kind, item, q.Reason, moving)
			if err != nil {
				return nil, err
			}
			receipts = append(receipts, held)
		}
	}
	var current row
	// Locked before the line of a bank statement it stands for, as by a comparison (bank_comparisons.go).
	err = tx.QueryRow(ctx, "SELECT id,kind,device::text,revision,data FROM entries WHERE event=$1 AND id=$2 FOR UPDATE", q.Event, q.Target).Scan(&current.ID, &current.Kind, &current.Device, &current.Revision, &current.Data)
	if errors.Is(err, pgx.ErrNoRows) || err == nil && current.Revision != q.Revision {
		return nil, problem{409, "This entry has changed or been removed. Reopen the list."}
	}
	if err != nil {
		return nil, err
	}
	if ledgerBooking {
		var assigned bool
		if err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT FROM event_bookings WHERE ledger=$1 AND entry=$2)", q.Event, current.ID).Scan(&assigned); err != nil {
			return nil, err
		}
		// An incoming invoice entered by mistake goes the same way; one an
		// expense pays is kept by the check of what refers to it below.
		if !slices.Contains(journalKinds, current.Kind) && (moving || current.Kind != "bill") {
			return nil, problem{409, "Only bookings can be deleted from or moved out of the cashbook."}
		}
		if assigned {
			return nil, problem{409, "This booking is assigned to an event. Remove the assignment first."}
		}
	}
	if err = entryChangeAllowed(ctx, tx, source, current, moving); err != nil {
		return nil, err
	}
	var destinationOp *string
	action := "Eintrag entfernt"
	if slices.Contains(journalKinds, current.Kind) {
		action = "Buchung storniert"
	}
	if moving {
		dest, err := lockOnlineEvent(ctx, tx, r, q.Destination)
		if err != nil {
			return nil, err
		}
		if !keepsBooks(dest.Role) {
			return nil, problem{403, "Write access is required."}
		}
		replacement := op{ID: uuid(), Target: uuid(), Kind: current.Kind, Data: current.Data}
		if current.Data.Bar != "" && q.Bar == "" || current.Data.Wallet != "" && q.Wallet == "" ||
			current.Data.Account != "" && q.Account == "" || current.Data.To != "" && q.To == "" {
			return nil, fail("Select new assignments for this entry in the destination workspace.")
		}
		replacement.Data.Bar = q.Bar
		replacement.Data.Wallet = q.Wallet
		replacement.Data.Account = q.Account
		replacement.Data.To = q.To
		// References selected during the move are always scoped to the destination,
		// including installations with optional account assignment.
		for _, ref := range []string{q.Account, q.To} {
			if ref == "" {
				continue
			}
			var found bool
			if err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT FROM entries WHERE event=$1 AND id=$2 AND kind IN ('account','wallet'))", dest.Event, ref).Scan(&found); err != nil {
				return nil, err
			}
			if !found {
				return nil, fail("Select an account or wallet in the destination workspace.")
			}
		}
		if q.Wallet != "" {
			var settled bool
			if err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT FROM entries WHERE event=$1 AND id IN ('settlement-total','settlement:' || $2))", dest.Event, q.Wallet).Scan(&settled); err != nil {
				return nil, err
			}
			if settled {
				return nil, problem{409, "The destination wallet has already been settled."}
			}
		}
		if isGift(replacement.Kind, replacement.Data.Label) {
			var reported bool
			// A general cashbook's review holds the donations of every workspace,
			// from its format 2 on.
			if err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT FROM donation_reports r JOIN events g ON g.id=r.event WHERE (r.event=$1 OR g.general_ledger AND convert_from(r.payload,'UTF8')::jsonb->>'Format'='BONFIRE-Spendenpruefung/2') AND r.period=$2)", dest.Event, donationPeriod(current.Data)).Scan(&reported); err != nil {
				return nil, err
			}
			if reported {
				return nil, problem{409, "A donation review already exists for this period in the destination workspace."}
			}
		}
		if replacement.Data.Fields["sale"] != "" || strings.HasPrefix(replacement.Data.Reference, "source:") {
			return nil, problem{409, "This entry references a source tied to its event."}
		}
		if err = validate(op{ID: replacement.ID, Target: replacement.Target, Kind: replacement.Kind, Seq: dest.Last + 1, Data: replacement.Data}, dest.Accounts); err != nil {
			return nil, err
		}
		if err = accept(ctx, tx, &dest, replacement); err != nil {
			return nil, err
		}
		if err = attachReceipts(ctx, tx, &dest, replacement.Target, receipts); err != nil {
			return nil, err
		}
		if err = moveLines(ctx, tx, q.Event, q.Target, dest.Event, replacement.Target); err != nil {
			return nil, err
		}
		// So do the link its receipt was asked for with, what is stated in place of one and what an auditor asked.
		if _, err = tx.Exec(ctx, `WITH asked AS (UPDATE receipt_requests SET event=$3,entry=$4 WHERE event=$1 AND entry=$2),
				questions AS (UPDATE booking_questions SET event=$3,entry=$4 WHERE event=$1 AND entry=$2)
			UPDATE own_receipts SET event=$3,entry=$4 WHERE event=$1 AND entry=$2`, q.Event, q.Target, dest.Event, replacement.Target); err != nil {
			return nil, err
		}
		if _, err = tx.Exec(ctx, "UPDATE devices SET last_seq=$1,last_seen=now() WHERE id=$2", dest.Last, dest.ID); err != nil {
			return nil, err
		}
		if err = audit(ctx, tx, dest.Event, dest.User, "Umbuchung aus Veranstaltung · "+q.Event, replacement.ID); err != nil {
			return nil, err
		}
		destinationOp = &replacement.ID
		action = "Eintrag umgebucht"
	}
	if _, err = tx.Exec(ctx, "SELECT set_config('bonfire.device',$1,true)", source.ID); err != nil {
		return nil, err
	}
	if slices.Contains(journalKinds, current.Kind) {
		_, err = tx.Exec(ctx, `INSERT INTO journal_history(event,target,operation,revision,direction,kind,data,actor)
		SELECT event,id,$3,revision,-1,kind,data,$4 FROM entries WHERE event=$1 AND id=$2`, q.Event, q.Target, q.Request, source.User)
		if err != nil {
			return nil, err
		}
	}
	_, err = tx.Exec(ctx, `INSERT INTO operations(id,event,device,seq,digest,target,base,kind,data,outcome) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, q.Request, q.Event, source.ID, source.Last+1, digest, q.Target, current.Revision, current.Kind, current.Data, action)
	if err != nil {
		return nil, err
	}
	if _, err = tx.Exec(ctx, "INSERT INTO entry_removals(event,target,operation,destination_operation,cash_order) SELECT event,id,$3,$4,cash_order FROM entries WHERE event=$1 AND id=$2", q.Event, q.Target, q.Request, destinationOp); err != nil {
		return nil, err
	}

	if _, err = tx.Exec(ctx, "UPDATE devices SET last_seq=$1,last_seen=now() WHERE id=$2", source.Last+1, source.ID); err != nil {
		return nil, err
	}
	if err = auditDecision(ctx, tx, q.Event, source.User, action+" · "+auditWithheld, q.Request, q.Reason); err != nil {
		return nil, err
	}
	return true, tx.Commit(ctx)
}
