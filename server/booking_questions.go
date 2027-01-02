package main

import (
	"context"
	"net/http"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

// An auditor asks about a single booking and who keeps the books answers beside
// it, until it is settled. The messages change nothing in the books: a closed
// year takes them too. They stay as they were sent; only the last one can be
// taken back, by who sent it.

const longestMessage = 1000

// bookingMessage is a question or, where Answer is set, an answer. Mine: the reader sent it.
type bookingMessage struct {
	ID, Text, By string
	Answer, Mine bool
	At           time.Time
}

// bookingMessages gives those of a workspace by their bookings, in the order they were sent.
func bookingMessages(ctx context.Context, tx pgx.Tx, d device) (map[string][]bookingMessage, error) {
	rows, err := tx.Query(ctx, `SELECT q.entry,q.id::text,q.body,`+accountLabel+`,q.answer,q.sent_by=$2,q.sent_at FROM booking_questions q
		JOIN entries b ON b.event=q.event AND b.id=q.entry JOIN users u ON u.name=q.sent_by WHERE q.event=$1 ORDER BY q.entry,q.place`, d.Event, d.User)
	if err != nil {
		return nil, err
	}
	sent := map[string][]bookingMessage{}
	var booking string
	var one bookingMessage
	_, err = pgx.ForEachRow(rows, []any{&booking, &one.ID, &one.Text, &one.By, &one.Answer, &one.Mine, &one.At}, func() error {
		sent[booking] = append(sent[booking], one)
		return nil
	})
	return sent, err
}

// askedBooking is a booking whose Last message waits for the reader: the
// question for who keeps the books, the answer for the auditor who asked.
type askedBooking struct{ Event, Booking, Label, Last string }

// askedBookings gives them from every workspace the account opens, the oldest message first.
func askedBookings(ctx context.Context, tx pgx.Tx, d device) ([]askedBooking, error) {
	rows, err := tx.Query(ctx, `SELECT event::text,entry,label,id::text FROM (
			SELECT DISTINCT ON (q.event,q.entry) q.event,q.entry,coalesce(b.data->>'Label','') AS label,q.id,q.answer,q.place
			FROM booking_questions q JOIN events e ON e.id=q.event JOIN entries b ON b.event=q.event AND b.id=q.entry
			WHERE $1 OR (EXISTS(SELECT FROM event_access g WHERE g.event=q.event AND g.username=$2)
				AND EXISTS(SELECT FROM booking_questions m WHERE m.event=q.event AND m.entry=q.entry AND m.sent_by=$2))
			ORDER BY q.event,q.entry,q.place DESC) last
		WHERE answer<>$1 ORDER BY place`, keepsBooks(d.Role), d.User)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[askedBooking])
}

type bookingMessageRequest struct {
	Event, Booking, ID, Text string
	// Gone takes the message back.
	Gone bool
}

// askAboutBooking keeps a message about a booking, or takes it back.
func (a *app) askAboutBooking(ctx context.Context, _ http.ResponseWriter, r *http.Request) (any, error) {
	var q bookingMessageRequest
	if err := read(r, &q); err != nil {
		return nil, err
	}
	q.Text = strings.TrimSpace(q.Text)
	if !idPattern.MatchString(q.ID) {
		return nil, fail("Invalid input.")
	}
	if !q.Gone && (q.Text == "" || chars(q.Text) > longestMessage) {
		return nil, fail("Enter a text of up to 1000 characters.")
	}
	return a.besideBooksAs(ctx, r, q.Event, seesReports, func(tx pgx.Tx, d device) error {
		var there bool
		if err := tx.QueryRow(ctx, "SELECT EXISTS(SELECT FROM entries WHERE event=$1 AND id=$2 AND kind=ANY($3))", d.Event, q.Booking, bookingKinds).Scan(&there); err != nil {
			return err
		}
		if !there {
			return problem{404, "This booking is no longer available."}
		}
		if q.Gone {
			return q.takeBack(ctx, tx, d)
		}
		return q.send(ctx, tx, d)
	})
}

func (q bookingMessageRequest) send(ctx context.Context, tx pgx.Tx, d device) error {
	action, answers := "Rückfrage gestellt", keepsBooks(d.Role)
	if answers {
		action = "Rückfrage beantwortet"
		var asked bool
		if err := tx.QueryRow(ctx, "SELECT EXISTS(SELECT FROM booking_questions WHERE event=$1 AND entry=$2 AND NOT answer)", d.Event, q.Booking).Scan(&asked); err != nil {
			return err
		}
		if !asked {
			return problem{409, "This question was taken back meanwhile."}
		}
	}
	tag, err := tx.Exec(ctx, `INSERT INTO booking_questions(id,event,entry,answer,body,sent_by) VALUES($1,$2,$3,$4,$5,$6)
		ON CONFLICT (id) DO NOTHING`, q.ID, d.Event, q.Booking, answers, q.Text, d.User)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		// Sent once more, as after an answer that got lost.
		var same bool
		if err = tx.QueryRow(ctx, "SELECT event=$2 AND entry=$3 AND body=$4 AND sent_by=$5 FROM booking_questions WHERE id=$1", q.ID, d.Event, q.Booking, q.Text, d.User).Scan(&same); err != nil {
			return err
		}
		if !same {
			return fail("Invalid input.")
		}
		return nil
	}
	return requestNoted(ctx, tx, d.Event, d.User, action, q.Booking)
}

// takeBack removes a message nobody has written after. Asked for twice, nothing more happens.
func (q bookingMessageRequest) takeBack(ctx context.Context, tx pgx.Tx, d device) error {
	rows, err := tx.Query(ctx, `DELETE FROM booking_questions q WHERE q.id=$1 AND q.event=$2 AND q.entry=$3 AND q.sent_by=$4
		AND NOT EXISTS(SELECT FROM booking_questions m WHERE m.event=q.event AND m.entry=q.entry AND m.place>q.place) RETURNING q.answer`, q.ID, d.Event, q.Booking, d.User)
	if err != nil {
		return err
	}
	gone, err := pgx.CollectRows(rows, pgx.RowTo[bool])
	if err != nil {
		return err
	}
	if len(gone) == 0 {
		var still bool
		if err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT FROM booking_questions WHERE id=$1)", q.ID).Scan(&still); err == nil && still {
			err = problem{409, "Somebody has written after it meanwhile."}
		}
		return err
	}
	action := "Rückfrage zurückgenommen"
	if gone[0] {
		action = "Antwort zurückgenommen"
	}
	return requestNoted(ctx, tx, d.Event, d.User, action, q.Booking)
}
