package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"maps"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
)

// A receipt can be kept before anyone books it. It belongs to the installation
// and is seen by every account that keeps the books, whichever workspace is
// open. Its booking takes it over (takeWaitingReceipt), so it is booked once.
type waitingReceipt struct {
	ID, Name, Note, By string
	// Whether the account that asks took it.
	Own bool
	// When it was taken.
	At time.Time
	// A small picture of a photo; none for a PDF.
	Preview []byte
	// What its square code says: the moment a till printed it, as "2026-12-29T17:42",
	// and the amount in cents. Empty and 0 without one.
	Printed string
	Amount  int64
}

const (
	// More than this is a pile nobody books; the page loads them all at once.
	mostWaitingReceipts = 200
	// The longest note of one.
	mostNote = 200
)

const (
	receiptGone  = "This receipt is no longer waiting: someone booked or removed it."
	bookkeepOnly = "Write access is required."
)

// waitingCount is how many of them wait, and of how many the code gave day and amount. One that
// was asked for waits at its booking and is not among them (receipt_requests.go).
type waitingCount struct {
	Waiting int `json:"waiting"`
	Read    int `json:"read"`
}

func countWaiting(ctx context.Context, tx pgx.Tx) (n waitingCount, err error) {
	err = tx.QueryRow(ctx, "SELECT count(*),count(*) FILTER (WHERE printed_at IS NOT NULL AND amount IS NOT NULL) FROM waiting_receipts w WHERE NOT "+atItsBooking).Scan(&n.Waiting, &n.Read)
	return n, err
}

// waitingReceipts lists them in the order they were taken.
func (a *app) waitingReceipts(ctx context.Context, _ http.ResponseWriter, r *http.Request) (any, error) {
	name, err := a.keepsBooksNow(ctx, r)
	if err != nil {
		return nil, err
	}
	rows, err := a.db.Query(ctx, `SELECT w.id::text,w.name,w.note,`+accountLabel+`,w.taken_by=$1,coalesce(w.taken_at,w.created_at) AS taken,f.preview,
			coalesce(to_char(w.printed_at,'YYYY-MM-DD"T"HH24:MI'),''),coalesce(w.amount,0)
		FROM waiting_receipts w JOIN waiting_receipt_files f ON f.receipt=w.id JOIN users u ON u.name=w.taken_by
		WHERE NOT `+atItsBooking+` ORDER BY taken,w.id`, name)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[waitingReceipt])
}

func (a *app) keepsBooksNow(ctx context.Context, r *http.Request) (string, error) {
	name, role, err := a.auth(ctx, r)
	if err == nil && !keepsBooks(role) {
		err = problem{403, bookkeepOnly}
	}
	return name, err
}

// waitingReceiptFile sends the file of one, as a booking's receipt is sent.
func (a *app) waitingReceiptFile(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	name, body, err := a.waitingReceiptContent(r.Context(), r)
	if err != nil {
		route(func(context.Context, http.ResponseWriter, *http.Request) (any, error) { return nil, err })(w, r)
		return
	}
	sendEvidence(w, r, name, body, "inline")
}

func (a *app) waitingReceiptContent(ctx context.Context, r *http.Request) (name string, body []byte, err error) {
	if _, err = a.keepsBooksNow(ctx, r); err != nil {
		return "", nil, err
	}
	id := r.URL.Query().Get("id")
	if !idPattern.MatchString(id) {
		return "", nil, fail("Select a receipt.")
	}
	err = a.db.QueryRow(ctx, "SELECT w.name,f.file FROM waiting_receipts w JOIN waiting_receipt_files f ON f.receipt=w.id WHERE w.id=$1", id).Scan(&name, &body)
	if errors.Is(err, pgx.ErrNoRows) {
		err = problem{404, receiptGone}
	}
	return name, body, err
}

// writesReceipts starts a change by an account that keeps the books.
func (a *app) writesReceipts(ctx context.Context, tx pgx.Tx, r *http.Request) (string, error) {
	if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock_shared(751025)"); err != nil {
		return "", err
	}
	name, role, err := a.authenticate(ctx, tx, r)
	if err != nil {
		return "", err
	}
	if !keepsBooks(role) {
		return "", problem{403, bookkeepOnly}
	}
	if err = waitingInTurn(ctx, tx); err != nil {
		return "", err
	}
	return name, setAuditActor(ctx, tx, name)
}

// waitingReceiptsLock lets all that keeps, books or removes a waiting receipt follow one another
// (lockBatchResources takes it for a booking): a late repeat of an upload then finds what became
// of the receipt.
const waitingReceiptsLock = "waiting-receipts"

func waitingInTurn(ctx context.Context, tx pgx.Tx) error {
	_, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock(hashtextextended($1,0))", waitingReceiptsLock)
	return err
}

// takenAt is when a device says it took a receipt: one sent once the network is
// back keeps its day. A clock that is ahead or far behind says nothing.
func takenAt(said *time.Time) *time.Time {
	now := time.Now()
	if said == nil || said.After(now) || said.Before(now.AddDate(-1, 0, 0)) {
		return nil
	}
	return said
}

// printedAt is when a till printed a receipt, as its code says it. What no till
// can have printed by now is left out: nothing in a code is worth refusing the
// receipt for.
func printedAt(said string) *time.Time {
	at, err := time.Parse("2006-01-02T15:04", said)
	if err != nil || at.Year() < 2016 || at.After(time.Now().AddDate(0, 0, 1)) {
		return nil
	}
	return &at
}

// sentReceipt is a receipt as a page sends it.
type sentReceipt struct {
	ID, Name      string
	File, Preview []byte
	At            *time.Time
	Printed       string
	Amount        int64
	// Who took it, or asked for it. A note follows by itself, except with one that was asked for.
	user, note string
}

// check also names one that came without a name.
func (in *sentReceipt) check() error {
	in.Name = strings.TrimSpace(in.Name)
	if len(in.Preview) > 32<<10 || len(in.Preview) > 0 && !bytes.HasPrefix(in.Preview, []byte{0xff, 0xd8, 0xff}) {
		return fail("Invalid input.")
	}
	if in.Name == "" {
		in.Name = "Receipt"
	}
	if !attachmentNameFits(in.Name) {
		return fail("The file name is too long.")
	}
	return receiptFile(in.File)
}

func (in sentReceipt) keep(ctx context.Context, tx pgx.Tx) error {
	digest := sha256.Sum256(in.File)
	if in.Amount < 0 || in.Amount > 999999999999 {
		in.Amount = 0
	}
	// The clocks of the server and the database may differ by a moment.
	if _, err := tx.Exec(ctx, `INSERT INTO waiting_receipts(id,name,note,size,digest,taken_by,taken_at,printed_at,amount)
		VALUES($1,$2,$3,$4,$5,$6,least($7::timestamptz,now()),$8,nullif($9::bigint,0))`,
		in.ID, in.Name, in.note, len(in.File), digest[:], in.user, takenAt(in.At), printedAt(in.Printed), in.Amount); err != nil {
		return err
	}
	_, err := tx.Exec(ctx, "INSERT INTO waiting_receipt_files(receipt,file,preview) VALUES($1,$2,$3)", in.ID, in.File, in.Preview)
	return err
}

// addWaitingReceipt keeps a receipt, once however often it is sent: the page
// names it by an ID of its own, which its supporting document keeps. One booked
// or removed before it is sent again after a lost answer does not come back: the
// change log outlasts it. A note follows by itself (changeWaitingReceipt), so a
// repeat brings no old one.
func (a *app) addWaitingReceipt(ctx context.Context, _ http.ResponseWriter, r *http.Request) (any, error) {
	var in sentReceipt
	if err := read(r, &in); err != nil {
		return nil, err
	}
	if !idPattern.MatchString(in.ID) {
		return nil, fail("Invalid input.")
	}
	if err := in.check(); err != nil {
		return nil, err
	}
	tx, err := a.db.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	if in.user, err = a.writesReceipts(ctx, tx, r); err != nil {
		return nil, err
	}
	var waits, came bool
	if err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT FROM waiting_receipts WHERE id::text=$1),
		EXISTS(SELECT FROM audit WHERE entity_type='waiting_receipts' AND subject=$1)`, in.ID).Scan(&waits, &came); err != nil {
		return nil, err
	}
	now, err := countWaiting(ctx, tx)
	if err != nil {
		return nil, err
	}
	switch {
	case waits:
		return keptReceipt{true, now}, nil
	case came:
		return nil, problem{410, receiptGone}
	case now.Waiting >= mostWaitingReceipts:
		return nil, problem{409, "Too many receipts are waiting. Book or remove some of them first."}
	}
	if err = in.keep(ctx, tx); err != nil {
		return nil, err
	}
	if _, err = tx.Exec(ctx, "INSERT INTO audit(username,action,subject) VALUES($1,'Beleg zum Verbuchen abgelegt',$2)", in.user, in.ID); err != nil {
		return nil, err
	}
	if now, err = countWaiting(ctx, tx); err != nil {
		return nil, err
	}
	return keptReceipt{true, now}, tx.Commit(ctx)
}

// keptReceipt answers for a receipt that is kept, with the number of those that wait now.
type keptReceipt struct {
	Saved bool `json:"saved"`
	waitingCount
}

// changeWaitingReceipt gives a waiting receipt another note, or removes it, with the request it answered.
func (a *app) changeWaitingReceipt(ctx context.Context, _ http.ResponseWriter, r *http.Request) (any, error) {
	var in struct {
		ID, Note string
		Remove   bool
	}
	if err := read(r, &in); err != nil {
		return nil, err
	}
	in.Note = strings.TrimSpace(in.Note)
	if !idPattern.MatchString(in.ID) || utf8.RuneCountInString(in.Note) > mostNote {
		return nil, fail("Invalid input.")
	}
	tx, err := a.db.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	user, err := a.writesReceipts(ctx, tx, r)
	if err != nil {
		return nil, err
	}
	saved := map[string]bool{"saved": true}
	if !in.Remove {
		tag, err := tx.Exec(ctx, "UPDATE waiting_receipts SET note=$2 WHERE id=$1", in.ID, in.Note)
		if err != nil {
			return nil, err
		}
		if tag.RowsAffected() == 0 {
			return nil, problem{410, receiptGone}
		}
		return saved, tx.Commit(ctx)
	}
	tag, err := tx.Exec(ctx, "WITH answered AS (DELETE FROM receipt_requests WHERE id=$1) DELETE FROM waiting_receipts WHERE id=$1", in.ID)
	// One that is gone already needs no removal.
	if err != nil || tag.RowsAffected() == 0 {
		return saved, err
	}
	if _, err = tx.Exec(ctx, "INSERT INTO audit(username,action,subject) VALUES($1,'Wartender Beleg entfernt',$2)", user, in.ID); err != nil {
		return nil, err
	}
	return saved, tx.Commit(ctx)
}

// takeWaitingReceipt makes a waiting receipt the file of the new supporting
// document that has its ID. Of two accounts that book the same one at a time,
// the second is refused with its booking.
func takeWaitingReceipt(ctx context.Context, tx pgx.Tx, d device, o *op) error {
	if !d.Online || o.Kind != "attachment" || o.Base != 0 || o.Data.File != "" || o.Data.Fields["sha256"] != "" || !idPattern.MatchString(o.Target) {
		return fail("A waiting receipt goes into a new supporting document.")
	}
	var digest, file []byte
	var name string
	err := tx.QueryRow(ctx, `WITH answered AS (DELETE FROM receipt_requests WHERE id=$1),
			taken AS (DELETE FROM waiting_receipts WHERE id=$1 RETURNING id,name,digest)
		SELECT t.name,t.digest,f.file FROM taken t JOIN waiting_receipt_files f ON f.receipt=t.id`, o.Target).Scan(&name, &digest, &file)
	if errors.Is(err, pgx.ErrNoRows) {
		return problem{409, receiptGone}
	}
	if err != nil {
		return err
	}
	// The operation as it was sent stays as it is.
	o.Data.Fields = maps.Clone(o.Data.Fields)
	if o.Data.Fields == nil {
		o.Data.Fields = map[string]string{}
	}
	o.Data.Fields["sha256"], o.Data.Fields["size"] = hex.EncodeToString(digest), strconv.Itoa(len(file))
	o.Data.Filename, o.Data.File = name, base64.StdEncoding.EncodeToString(file)
	return nil
}
