package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"io"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

// Whoever keeps the books can ask someone without an account for the receipt of
// a booking: a link opens a page that says which one is wanted and takes the
// photo (web/receipt-link.js). What comes waits among the waiting receipts under
// the ID of its request, and its booking shows it until someone accepts it
// there. Nobody can be asked before an administrator allows it.
//
// The link's secret stands in the part of an address that a browser sends to no
// server, and only its digest is kept. A link is good for one receipt and for
// two weeks. It ends with its booking, with any other receipt for it and with
// the permission, and rests while nothing can be booked there.

const (
	// linkDays is for how many days after the one it was made on a link works.
	linkDays = "14"
	// linkUpload is the most the page behind a link sends: a receipt of the
	// largest size, written as text, and its picture.
	linkUpload = 6 << 20
)

// askedKinds are the bookings that usually have a receipt (receiptKinds in web/app.js).
var askedKinds = []string{"expense", "bill", "outlay", "fee"}

// openRequests are the requests q of workspaces e whose booking takes a receipt: neither is the workspace closed, nor the period
// of the booking approved (approvedPeriods).
const openRequests = `receipt_requests q JOIN events e ON e.id=q.event AND NOT e.closed AND NOT EXISTS(SELECT FROM period_closures p
	JOIN entries d ON d.event=q.event AND d.id=q.entry AND d.data->>'Date' BETWEEN p.starts::text AND p.ends::text
	WHERE p.reopened_at IS NULL AND (p.fiscal_year IS NULL OR p.fiscal_year=e.fiscal_year))`

// atItsBooking is whether a waiting receipt w was asked for: then its booking
// shows it, not the list of the others.
const atItsBooking = "EXISTS(SELECT FROM " + openRequests + " WHERE q.id=w.id)"

var (
	receiptCame = problem{409, "The receipt has arrived. Look at it first."}
	// One answer for every link that does not work, so it tells nothing more.
	linkOver = problem{410, "This link is no longer valid. Either the receipt is there by now, or its time is up."}
)

// wantedReceipt is what the page behind a link says: for whom the receipt is
// and which one, but never its amount. Whoever makes the link is shown the same.
type wantedReceipt struct {
	id, event, booking, asker string

	From, Title, Partner, Day, Until string
	// It came and waits to be looked at.
	Received bool
}

// findWanted reads the request that a condition on q names, if it still counts.
func findWanted(ctx context.Context, tx pgx.Tx, where string, args ...any) (w wantedReceipt, err error) {
	// The partner is the contact of the booking or of the invoice it pays, else the issuer as typed (partnerOf in web/booking-filters.js).
	err = tx.QueryRow(ctx, `SELECT q.id::text,q.event::text,q.entry,q.asked_by,coalesce(b.data->>'Label',''),
			coalesce(nullif((SELECT c.data->>'Label' FROM directory c WHERE c.id=coalesce(nullif(b.data->>'Contact',''),
				(SELECT max(i.data->>'Contact') FROM entries i WHERE i.event=b.event AND i.id IN (b.data->>'Reference',b.data->'Fields'->>'bill')))),''),
				b.data->'Fields'->>'issuer',''),
			coalesce(b.data->>'Date',''),q.until::text,EXISTS(SELECT FROM waiting_receipts w WHERE w.id=q.id)
		FROM `+openRequests+` JOIN entries b ON b.event=q.event AND b.id=q.entry WHERE q.until>=`+viennaDay+` AND `+where, args...).
		Scan(&w.id, &w.event, &w.booking, &w.asker, &w.Title, &w.Partner, &w.Day, &w.Until, &w.Received)
	if errors.Is(err, pgx.ErrNoRows) {
		return w, linkOver
	}
	if err != nil {
		return w, err
	}
	p, _, err := installationProfile(ctx, tx)
	w.From = p.Data.Label
	return w, err
}

// requestNoted puts what became of a request into the log, under the key that its booking has there.
func requestNoted(ctx context.Context, tx pgx.Tx, event, user, action, booking string) error {
	_, err := tx.Exec(ctx, "INSERT INTO audit(event,username,action,subject) VALUES($1,$2,$3,audit_object_key('object',to_jsonb($4::text)))", event, user, action, booking)
	return err
}

// endRequest ends the request for a booking, unless its receipt came already.
func endRequest(ctx context.Context, tx pgx.Tx, event, booking string) (ended, came bool, err error) {
	err = tx.QueryRow(ctx, `WITH over AS (DELETE FROM receipt_requests q WHERE q.event=$1 AND q.entry=$2
				AND NOT EXISTS(SELECT FROM waiting_receipts w WHERE w.id=q.id) RETURNING 1)
		SELECT EXISTS(SELECT FROM over),EXISTS(SELECT FROM receipt_requests q JOIN waiting_receipts w ON w.id=q.id WHERE q.event=$1 AND q.entry=$2)`,
		event, booking).Scan(&ended, &came)
	return ended, came, err
}

// askForReceipt makes the link for a booking. Its secret is given out this once; a link made before works no longer.
// Withdraw ends the last one without a new one.
func (a *app) askForReceipt(ctx context.Context, _ http.ResponseWriter, r *http.Request) (any, error) {
	var in struct {
		Event, Booking string
		Withdraw       bool
	}
	if err := read(r, &in); err != nil {
		return nil, err
	}
	var made struct {
		Secret, Address string
		wantedReceipt
	}
	_, err := a.besideBooks(ctx, r, in.Event, func(tx pgx.Tx, d device) error {
		if err := waitingInTurn(ctx, tx); err != nil {
			return err
		}
		ended, came, err := endRequest(ctx, tx, d.Event, in.Booking)
		switch {
		case err != nil:
			return err
		case came:
			return receiptCame
		case in.Withdraw && ended:
			return requestNoted(ctx, tx, d.Event, d.User, "Beleganforderung zurückgezogen", in.Booking)
		case in.Withdraw:
			return nil
		}
		if err = canBeAsked(ctx, tx, d, in.Booking); err != nil {
			return err
		}
		id := uuid()
		made.Secret, made.Address = linkSecret(), publicAddress()
		if _, err = tx.Exec(ctx, "INSERT INTO receipt_requests(id,event,entry,token,asked_by,until) VALUES($1,$2,$3,$4,$5,"+viennaDay+"+"+linkDays+")",
			id, d.Event, in.Booking, hash(made.Secret), d.User); err != nil {
			return err
		}
		if made.wantedReceipt, err = findWanted(ctx, tx, "q.id=$1", id); err != nil {
			return err
		}
		return requestNoted(ctx, tx, d.Event, d.User, "Beleg per Link angefordert", in.Booking)
	})
	return made, err
}

// canBeAsked tells whether the receipt of a booking may be asked for now.
func canBeAsked(ctx context.Context, tx pgx.Tx, d device, booking string) error {
	policy, err := readSignInPolicy(ctx, tx)
	if err != nil {
		return err
	}
	if !policy.ReceiptLinks {
		return problem{403, "Receipts cannot be asked for by link here. An administrator can allow it on the page “Users”."}
	}
	need, err := receiptNeeded(ctx, tx, d, booking)
	switch {
	case err != nil:
		return err
	case !need.usual:
		return fail("Only the receipt of an expense can be asked for.")
	case need.filed || need.stated:
		return problem{409, "This booking has a receipt by now."}
	}
	return nil
}

// receiptNeed is how it stands with the receipt of a booking: whether one like it usually has a receipt, whether a file is
// attached, and whether something is stated in its place (own_receipts.go).
type receiptNeed struct{ usual, filed, stated bool }

// receiptNeeded reads it. A booking that takes no receipt any more is refused.
func receiptNeeded(ctx context.Context, tx pgx.Tx, d device, booking string) (need receiptNeed, err error) {
	if d.Closed {
		return need, problem{403, "Entry is locked."}
	}
	var day string
	err = tx.QueryRow(ctx, `SELECT coalesce(b.data->>'Date',''),b.kind=ANY($3),
			EXISTS(SELECT FROM entries f WHERE f.event=b.event AND f.kind='attachment' AND f.attachment_metadata->>'Reference'=b.id),
			EXISTS(SELECT FROM own_receipts o WHERE o.event=b.event AND o.entry=b.id)
		FROM entries b WHERE b.event=$1 AND b.id=$2`, d.Event, booking, askedKinds).Scan(&day, &need.usual, &need.filed, &need.stated)
	if errors.Is(err, pgx.ErrNoRows) {
		return need, problem{409, "This entry is no longer available."}
	}
	if err != nil || !need.usual {
		return need, err
	}
	approved, err := protectedPeriod(ctx, tx, d, op{Target: booking, Data: data{Date: day}})
	if err == nil && approved {
		err = problem{409, inApprovedPeriod}
	}
	return need, err
}

// linkSecret has letters and digits only, so that no program that shows the link cuts it short.
func linkSecret() string {
	b := make([]byte, 16)
	rand.Read(b)
	return hex.EncodeToString(b)
}

// publicAddress is where BONFIRE says that it is reached, for a link made while it is open at another address.
func publicAddress() string {
	p, err := passkeyPolicy()
	if err != nil {
		return ""
	}
	return p.Config.RPOrigins[0]
}

// wantedBehind reads what a request with the secret of a link is about.
func wantedBehind(ctx context.Context, tx pgx.Tx, r *http.Request) (wantedReceipt, error) {
	return findWanted(ctx, tx, "q.token=$1", hash(r.Header.Get("X-Bonfire-Link")))
}

// openReceiptLink tells the page behind a link which receipt is wanted. It needs no account.
func (a *app) openReceiptLink(ctx context.Context, _ http.ResponseWriter, r *http.Request) (any, error) {
	tx, err := a.db.BeginTx(ctx, pgx.TxOptions{AccessMode: pgx.ReadOnly})
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	return wantedBehind(ctx, tx, r)
}

// takeLinkedReceipt keeps the receipt that the page behind a link sends, until someone who keeps the books looks at it.
// Sent again after a lost answer, it is there already.
func (a *app) takeLinkedReceipt(ctx context.Context, w http.ResponseWriter, r *http.Request) (any, error) {
	r.Body = http.MaxBytesReader(w, r.Body, linkUpload)
	answer, err := a.openReceiptLink(ctx, w, r)
	known, _ := answer.(wantedReceipt)
	if err != nil || known.Received {
		// Nothing of it is kept in memory, but it is read to its end, so the browser takes the answer.
		_, _ = io.Copy(io.Discard, r.Body)
		return answer, err
	}
	var in struct {
		Name, Note    string
		File, Preview []byte
	}
	if err = read(r, &in); err != nil {
		return nil, err
	}
	in.Note = strings.TrimSpace(in.Note)
	if utf8.RuneCountInString(in.Note) > mostNote {
		return nil, fail("Invalid input.")
	}
	sent := sentReceipt{Name: in.Name, File: in.File, Preview: in.Preview, note: in.Note}
	if err = sent.check(); err != nil {
		return nil, err
	}
	tx, err := a.db.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	if _, err = tx.Exec(ctx, "SELECT pg_advisory_xact_lock_shared(751025)"); err != nil {
		return nil, err
	}
	// The workspace comes before the waiting receipts, as for everything else that changes both: the line in the log needs it.
	if _, err = tx.Exec(ctx, "SELECT FROM events WHERE id=$1 FOR KEY SHARE", known.event); err != nil {
		return nil, err
	}
	if err = waitingInTurn(ctx, tx); err != nil {
		return nil, err
	}
	// It may have ended, or the same one may have come, since.
	wanted, err := wantedBehind(ctx, tx, r)
	if err != nil || wanted.Received {
		return wanted, err
	}
	if err = setAuditActor(ctx, tx, "service/system"); err != nil {
		return nil, err
	}
	sent.ID, sent.user = wanted.id, wanted.asker
	if err = sent.keep(ctx, tx); err != nil {
		var refused *pgconn.PgError
		if errors.As(err, &refused) && refused.Code == booksHeld {
			// What is wrong with the books is nobody's business out there.
			err = problem{423, "No receipt can be taken at the moment. Try again tomorrow."}
		}
		return nil, err
	}
	if err = requestNoted(ctx, tx, wanted.event, "service/system", "Angeforderter Beleg eingelangt", wanted.booking); err != nil {
		return nil, err
	}
	wanted.Received = true
	return wanted, tx.Commit(ctx)
}

// askedReceipt is a request as the page shows it, with the receipt that came.
type askedReceipt struct {
	ID, Event, Booking, By string
	At                     time.Time
	Until                  string
	// Its time is up, unless the receipt came before.
	Over       bool
	Came       *time.Time
	Name, Note string
}

// receiptLinks tells a page whether receipts can be asked for, and what became of every one that was, oldest arrival first.
func receiptLinks(ctx context.Context, tx pgx.Tx) (allowed bool, asked []askedReceipt, err error) {
	policy, err := readSignInPolicy(ctx, tx)
	if err != nil {
		return false, nil, err
	}
	rows, err := tx.Query(ctx, `SELECT q.id::text,q.event::text,q.entry,`+accountLabel+`,q.asked_at,q.until::text,w.id IS NULL AND q.until<`+viennaDay+`,
			w.created_at,coalesce(w.name,''),coalesce(w.note,'')
		FROM `+openRequests+` JOIN users u ON u.name=q.asked_by LEFT JOIN waiting_receipts w ON w.id=q.id ORDER BY w.created_at,q.asked_at,q.id`)
	if err != nil {
		return false, nil, err
	}
	asked, err = pgx.CollectRows(rows, pgx.RowToStructByPos[askedReceipt])
	return policy.ReceiptLinks, asked, err
}

// allowReceiptLinks lets receipts be asked for by link, or ends it with every link that was made. What came stays among the
// waiting receipts.
func (a *app) allowReceiptLinks(ctx context.Context, _ http.ResponseWriter, r *http.Request) (any, error) {
	var q struct {
		Allowed               bool
		CurrentPassword, Code string
	}
	if err := read(r, &q); err != nil {
		return nil, err
	}
	return map[string]bool{"receiptLinks": q.Allowed}, a.changeSignInPolicy(ctx, r, q.CurrentPassword, q.Code, func(tx pgx.Tx, actor string, before signInPolicy) error {
		if before.ReceiptLinks == q.Allowed {
			return nil
		}
		if _, err := tx.Exec(ctx, `INSERT INTO session_policy(minutes,receipt_links) VALUES($1,$2)
			ON CONFLICT (scope) DO UPDATE SET receipt_links=EXCLUDED.receipt_links,changed_at=now()`, before.Minutes, q.Allowed); err != nil {
			return err
		}
		action := "Belege per Link erlaubt"
		if !q.Allowed {
			action = "Belege per Link nicht mehr erlaubt"
			if _, err := tx.Exec(ctx, "DELETE FROM receipt_requests"); err != nil {
				return err
			}
		}
		_, err := tx.Exec(ctx, "INSERT INTO audit(username,action,subject) VALUES($1,$2,'')", actor, action)
		return err
	})
}
