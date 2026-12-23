package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
)

// eventHandover hands an event's counted takings over to the general cashbook
// of its fiscal year: the cash goes into the cashbook as one receipt, which
// counts once, in the event's result, through its allocation to the count.
// What the till paid for the event is no longer there to hand over: that share
// of the takings stays posted in the event, beside the payments it covered.
// Receipt names a receipt already in the cashbook, such as one entered by hand;
// without it a new receipt is booked from Label, Date and Account. Observe
// records the event's observed balance after the handover in the same step, a
// new one under ActualLabel. Both labels come in the interface language.
type eventHandover struct {
	Event, Wallet, Request, Reason string
	Counted, PostRevision          int64
	// Linked is what the other receipts allocated to the count came to as the
	// dialog showed it; the amount handed over follows from it.
	Linked int64
	// Kept is the share of the takings the till paid out for the event, as the
	// dialog showed it.
	Kept                      int64 `json:",omitempty"`
	Receipt                   string
	SourceRevision, Revision  int64
	Label, Date, Account      string
	Observe                   bool
	ActualTarget, ActualLabel string
	ActualRevision, Actual    int64
	// Seen is the latest balance change of the event the observed balance was
	// worked out from; it is recorded only while no later change came in.
	Seen int64 `json:",string,omitempty"`
	// SeenRows names the event's amounts the dialog worked from; a removal of
	// one of them since changes the balance as well.
	SeenRows []string `json:",omitempty"`
	// Close closes the event in the same step, with ClosingNote for the
	// closing report: a close that is refused leaves no handover behind.
	Close       bool   `json:",omitempty"`
	ClosingNote string `json:",omitempty"`
}

func (a *app) handOverEvent(ctx context.Context, w http.ResponseWriter, r *http.Request) (any, error) {
	if _, role, err := a.auth(ctx, r); err != nil {
		return nil, err
	} else if !keepsBooks(role) {
		return nil, problem{403, "Write access is required."}
	}
	var q eventHandover
	if err := read(r, &q); err != nil {
		return nil, err
	}
	q.Reason, q.Label, q.ActualLabel = trimmed(q.Reason), strings.TrimSpace(q.Label), strings.TrimSpace(q.ActualLabel)
	q.ClosingNote = strings.TrimSpace(q.ClosingNote)
	if q.ClosingNote != "" && (!q.Close || utf8.RuneCountInString(q.ClosingNote) > 500) {
		return nil, fail("A closing note goes with a closing and has up to 500 characters.")
	}
	if len(q.SeenRows) > 20000 || slices.ContainsFunc(q.SeenRows, func(id string) bool { return !key.MatchString(id) }) {
		return nil, fail("Check the handover: the receipt, its date and a reason are needed.")
	}
	if !idPattern.MatchString(q.Event) || !idPattern.MatchString(q.Request) || (q.Wallet != "" && !key.MatchString(q.Wallet)) ||
		(q.Receipt != "" && (!key.MatchString(q.Receipt) || q.SourceRevision < 1)) || q.Revision < 0 || q.PostRevision < 0 || q.Counted < 0 || q.Linked < 0 || q.Kept < 0 ||
		short(q.Reason, 3) || chars(q.Reason) > 500 || (q.Receipt == "" && (q.Label == "" || chars(q.Label) > 200 || !date(q.Date))) ||
		(q.Observe && (q.Actual < 0 || q.ActualRevision < 0 || (q.ActualTarget != "" && !key.MatchString(q.ActualTarget)) ||
			(q.ActualTarget == "" && (q.ActualLabel == "" || chars(q.ActualLabel) > 200)))) {
		return nil, fail("Check the handover: the receipt, its date and a reason are needed.")
	}
	tx, err := a.db.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	if err = requireSession(ctx, tx, r, false); err != nil {
		return nil, err
	}
	// The same lock as an allocation: counts, receipt and allocations are read in one snapshot.
	if _, err = tx.Exec(ctx, "SELECT pg_advisory_xact_lock(751025)"); err != nil {
		return nil, err
	}
	d, err := lockOnlineEvent(ctx, tx, r, q.Event)
	if err != nil {
		return nil, err
	}
	if !keepsBooks(d.Role) {
		return nil, problem{403, "Write access is required."}
	}
	var source string
	if err = tx.QueryRow(ctx, `SELECT g.id::text FROM events e JOIN events g ON g.general_ledger AND g.fiscal_year=e.fiscal_year WHERE e.id=$1 AND NOT e.general_ledger`, q.Event).Scan(&source); errors.Is(err, pgx.ErrNoRows) {
		return nil, fail("Select an event in a fiscal year.")
	} else if err != nil {
		return nil, err
	}
	ledger, err := lockOnlineEvent(ctx, tx, r, source)
	if err != nil {
		return nil, err
	}
	if !keepsBooks(ledger.Role) {
		return nil, problem{403, "Write access to the general cashbook is required."}
	}
	encoded, err := json.Marshal(q)
	if err != nil {
		return nil, err
	}
	digest := hash(string(encoded))
	// A new receipt takes its ID from the request, so a retry answers as the first request did.
	receipt := q.Receipt
	if receipt == "" {
		receipt = walletBatchOperationID(q.Request, "handover-receipt")
	}
	if done, err := replayedAllocation(ctx, tx, q.Request, d.ID, digest); err != nil || done {
		if err != nil {
			return nil, err
		}
		return map[string]string{"Receipt": receipt}, tx.Commit(ctx)
	}
	if d.Closed || ledger.Closed {
		return nil, problem{409, "Reopen the affected workspace before changing an allocation."}
	}
	if q.Observe {
		// The observed balance was worked out from the event as shown; a booking since changes it.
		var later bool
		if err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT FROM entries WHERE event=$1 AND balance_order>$2 AND (kind=ANY($3) OR kind IN ('opening','actual','count')))
 OR EXISTS(SELECT FROM entry_removals WHERE event=$1 AND target=ANY($4))`, q.Event, q.Seen, journalKinds, q.SeenRows).Scan(&later); err != nil {
			return nil, err
		}
		if later {
			return nil, problem{409, "The event changed. Review the handover again."}
		}
	}
	if q.Observe && d.Accounts {
		return nil, fail("With account assignment, record the observed balance of each account on the closing page.")
	}
	// What the count leaves after the other receipts allocated to it.
	rows, err := tx.Query(ctx, `SELECT id,kind,device::text,revision,data FROM settlement_entries WHERE event=$1 AND (kind IN ('wallet','count','wallet-link') OR kind=ANY($2))`, q.Event, journalKinds)
	if err != nil {
		return nil, err
	}
	entries, err := pgx.CollectRows(rows, pgx.RowToStructByPos[row])
	if err != nil {
		return nil, err
	}
	// The allocations the dialog showed decide the amount the user confirmed.
	if linkedReceipts(entries, q.Wallet) != q.Linked {
		return nil, problem{409, "The count changed. Review settlement again."}
	}
	// So do the payments out of the till.
	if paidFromTakings(entries, q.Wallet, q.Counted) != q.Kept {
		return nil, problem{409, "The event changed. Review the handover again."}
	}
	var mine, revision int64
	if q.Receipt != "" {
		if err = tx.QueryRow(ctx, "SELECT coalesce(max(amount),0) FROM wallet_receipt_links WHERE source_event=$1 AND receipt=$2 AND event=$3 AND wallet=$4", source, receipt, q.Event, q.Wallet).Scan(&mine); err != nil {
			return nil, err
		}
	}
	// With nothing left to hand over, a handover made before is released; a new one needs cash.
	needed := q.Counted - q.Kept - (linkedReceipts(entries, q.Wallet) - mine)
	if needed < 0 {
		return nil, problem{409, "Other receipts allocated to this count exceed the cash to hand over. Reduce them first."}
	}
	if needed == 0 && mine == 0 {
		return nil, problem{409, "Nothing is left to hand over. Review the wallet settlement again."}
	}
	// A receipt that takes a higher amount is corrected before the allocation
	// grows; one that takes a lower amount after the allocation shrank, as an
	// allocation never exceeds its receipt.
	var lower *row
	if q.Receipt == "" {
		// The reference marks the description as the application's, as wallet-settlement does a settlement's.
		v := data{Label: q.Label, Date: q.Date, Amount: &needed, Method: "Bar", Account: q.Account, Reference: "event-handover"}
		if err = acceptOn(ctx, tx, &ledger, op{ID: walletBatchOperationID(q.Request, "handover"), Target: receipt, Kind: "income", Data: v}); err != nil {
			return nil, err
		}
		revision = 1
	} else {
		current, err := handoverReceipt(ctx, tx, q, source, needed, mine)
		if err != nil {
			return nil, err
		}
		revision = current.Revision
		switch amount := *current.Data.Amount; {
		case amount < needed:
			if revision, err = correctReceipt(ctx, tx, &ledger, q, current, needed); err != nil {
				return nil, err
			}
		case amount > needed && needed > 0:
			lower = &current
		}
	}
	// An unchanged allocation is recorded again, so the count is checked, the
	// event's own posting is set to what stays there and a retry finds the request.
	link := walletReceiptChange{Event: q.Event, Wallet: q.Wallet, Receipt: receipt, Request: q.Request, Reason: q.Reason,
		Revision: q.Revision, SourceRevision: revision, PostRevision: q.PostRevision, Amount: needed, Counted: q.Counted, CorrectPosted: true, handover: true}
	if d, err = linkWalletReceipt(ctx, tx, r, d, ledger, source, link, digest); err != nil {
		return nil, err
	}
	if lower != nil {
		if _, err = correctReceipt(ctx, tx, &ledger, q, *lower, needed); err != nil {
			return nil, err
		}
	}
	if q.Observe {
		if err = observeAfterHandover(ctx, tx, &d, q, source, receipt); err != nil {
			return nil, err
		}
	}
	// Each workspace's audit names its own device.
	for _, w := range []struct{ event, device string }{{d.Event, d.ID}, {source, ledger.ID}} {
		if _, err = tx.Exec(ctx, "SELECT set_config('bonfire.device',$1,true)", w.device); err != nil {
			return nil, err
		}
		if err = audit(ctx, tx, w.event, d.User, "Übergabe ans Kassenbuch", q.Request); err != nil {
			return nil, err
		}
	}
	if q.Close {
		if err = closeAfterHandover(ctx, tx, &d, q.ClosingNote); err != nil {
			return nil, err
		}
	}
	return map[string]string{"Receipt": receipt}, tx.Commit(ctx)
}

// closeAfterHandover closes the event in the handover's transaction, with the
// checks and records of its closing page, reading what the handover wrote.
func closeAfterHandover(ctx context.Context, tx pgx.Tx, d *device, note string) error {
	// The audit loop before left the general cashbook's device set.
	if _, err := tx.Exec(ctx, "SELECT set_config('bonfire.device',$1,true)", d.ID); err != nil {
		return err
	}
	if err := lockWorkspacePeriods(ctx, tx, d.Event); err != nil {
		return err
	}
	entries, conflicts, err := workspaceRows(ctx, tx, *d, "settlement_entries", false)
	if err != nil {
		return err
	}
	pending, err := unsealedDevices(ctx, tx, d.Event)
	if err != nil {
		return err
	}
	return closeWorkspace(ctx, tx, d, entries, pending, len(conflicts), note, "Veranstaltungsabschluss")
}

// replayedAllocation tells whether this request was carried out already, with
// the same details; other details under the same request are refused.
func replayedAllocation(ctx context.Context, tx pgx.Tx, request, actor string, digest []byte) (bool, error) {
	var saved []byte
	var owner string
	err := tx.QueryRow(ctx, "SELECT digest,actor::text FROM wallet_receipt_revisions WHERE request=$1", request).Scan(&saved, &owner)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	if owner != actor || !bytes.Equal(saved, digest) {
		return false, problem{409, "This allocation request already has different details."}
	}
	return true, nil
}

// acceptOn records one operation in a workspace for the online actor and
// moves its sequence on.
func acceptOn(ctx context.Context, tx pgx.Tx, d *device, o op) error {
	// The audit names the device of the workspace written, whichever was locked last.
	if _, err := tx.Exec(ctx, "SELECT set_config('bonfire.device',$1,true)", d.ID); err != nil {
		return err
	}
	if err := accept(ctx, tx, d, o); err != nil {
		return err
	}
	_, err := tx.Exec(ctx, "UPDATE devices SET last_seq=$1,last_seen=now() WHERE id=$2", d.Last, d.ID)
	return err
}

// handoverReceipt reads the cashbook receipt the handover uses, as the dialog
// showed it. Only the receipt this count was handed over with takes another
// amount, after a recount, and only while it counts for this count alone.
func handoverReceipt(ctx context.Context, tx pgx.Tx, q eventHandover, source string, needed, mine int64) (row, error) {
	var current row
	err := tx.QueryRow(ctx, "SELECT id,kind,device::text,revision,data FROM entries WHERE event=$1 AND id=$2 AND kind='income'", source, q.Receipt).Scan(&current.ID, &current.Kind, &current.Device, &current.Revision, &current.Data)
	if errors.Is(err, pgx.ErrNoRows) || err == nil && (current.Revision != q.SourceRevision || current.Data.Amount == nil) {
		return current, problem{409, "The selected receipt changed. Review it again."}
	}
	if err != nil {
		return current, err
	}
	// The handover moves cash; a receipt paid otherwise holds none. A release moves nothing.
	if needed > 0 && current.Data.Method != "" && current.Data.Method != "Bar" {
		return current, problem{409, "Choose a cash receipt for the handover."}
	}
	// A release, as on the allocation page, leaves the receipt as it is.
	if *current.Data.Amount == needed || needed == 0 {
		return current, nil
	}
	// Only a receipt a handover took follows a recount, and only while it still
	// states what was handed over; one that merely funds the count, or was
	// changed since, stays as entered.
	var handed int64
	if err = tx.QueryRow(ctx, `SELECT coalesce((SELECT amount FROM wallet_receipt_revisions WHERE source_event=$1 AND receipt=$2 AND event=$3 AND wallet=$4 AND handover AND amount>0
 ORDER BY revision DESC LIMIT 1),-1)`, source, q.Receipt, q.Event, q.Wallet).Scan(&handed); err != nil {
		return current, err
	}
	if mine == 0 || handed != *current.Data.Amount {
		return current, problem{409, "This receipt states another amount than the cash to hand over. Choose the receipt of this handover, or book a new one."}
	}
	var shared bool
	if err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT FROM wallet_receipt_links WHERE source_event=$1 AND receipt=$2 AND amount>0 AND NOT (event=$3 AND wallet=$4))", source, q.Receipt, q.Event, q.Wallet).Scan(&shared); err != nil {
		return current, err
	}
	if shared {
		return current, problem{409, "This receipt also counts for another event. Choose a receipt of this event alone."}
	}
	return current, nil
}

// handoverNote is the note of a receipt or an observed balance a handover
// wrote. The reason stays with the allocation, as with allocationNote.
const handoverNote = "Übergabe ans Kassenbuch"

// correctReceipt sets the receipt to the amount handed over and returns its
// new revision.
func correctReceipt(ctx context.Context, tx pgx.Tx, ledger *device, q eventHandover, current row, needed int64) (int64, error) {
	v := current.Data
	v.Amount = &needed
	v.Note = handoverNote
	v.BalanceOrder, v.PostingOrder = 0, 0
	v.dropPieces()
	if err := acceptOn(ctx, tx, ledger, op{ID: walletBatchOperationID(q.Request, "handover-receipt-amount"), Target: current.ID, Kind: "income", Base: current.Revision, Data: v}); err != nil {
		return 0, err
	}
	return current.Revision + 1, nil
}

// observeAfterHandover records what is left in the event once its cash went to
// the cashbook: its observed balance, corrected or new. One in an approved
// period stays with it, and what followed gets a balance of its own: on the
// event's last day or, where the period covers that as well or its balance is
// of that day or later, on the day of the last count or of the receipt,
// whichever is later.
func observeAfterHandover(ctx context.Context, tx pgx.Tx, d *device, q eventHandover, source, receipt string) error {
	target, base := q.ActualTarget, q.ActualRevision
	v, stays := data{Label: q.ActualLabel, Note: handoverNote}, ""
	if target == "" {
		// An event keeps one observed balance; one recorded since the dialog opened is corrected, not doubled.
		var held bool
		if err := tx.QueryRow(ctx, "SELECT EXISTS(SELECT FROM entries WHERE event=$1 AND kind='actual' AND data->>'Amount' IS NOT NULL)", d.Event).Scan(&held); err != nil {
			return err
		}
		if held {
			return problem{409, "The event changed. Review the handover again."}
		}
	} else {
		var current row
		err := tx.QueryRow(ctx, "SELECT id,kind,device::text,revision,data FROM entries WHERE event=$1 AND id=$2 AND kind='actual'", d.Event, target).Scan(&current.ID, &current.Kind, &current.Device, &current.Revision, &current.Data)
		if errors.Is(err, pgx.ErrNoRows) || err == nil && current.Revision != base {
			return problem{409, "The observed balance changed. Review it again."}
		}
		if err != nil {
			return err
		}
		approved, err := protectedPeriod(ctx, tx, *d, op{Target: target, Data: current.Data})
		if err != nil {
			return err
		}
		v = current.Data
		v.Note = handoverNote
		v.BalanceOrder, v.PostingOrder = 0, 0
		if approved {
			target, base, stays = "", 0, v.Date
		}
	}
	if target == "" {
		target = walletBatchOperationID(q.Request, "handover-actual")
		var after string
		if err := tx.QueryRow(ctx, `SELECT ends::text,greatest(ends::text,(SELECT max(data->>'Date') FROM entries WHERE event=$1 AND kind='count'),
 (SELECT data->>'Date' FROM entries WHERE event=$2 AND id=$3)) FROM events WHERE id=$1`, d.Event, source, receipt).Scan(&v.Date, &after); err != nil {
			return err
		}
		approved, err := protectedPeriod(ctx, tx, *d, op{Target: target, Data: v})
		if err != nil {
			return err
		}
		if approved || stays >= v.Date {
			v.Date = after
		}
	}
	// A balance dated before a posting it covers is not taken at closing.
	var latest string
	if err := tx.QueryRow(ctx, "SELECT coalesce(max(data->>'Date'),'') FROM entries WHERE event=$1 AND data->>'Amount' IS NOT NULL AND (kind=ANY($2) OR kind='opening')", d.Event, journalKinds).Scan(&latest); err != nil {
		return err
	}
	if latest > v.Date {
		v.Date = latest
	}
	v.Amount = &q.Actual
	return acceptOn(ctx, tx, d, op{ID: walletBatchOperationID(q.Request, "handover-observed"), Target: target, Kind: "actual", Base: base, Data: v})
}
