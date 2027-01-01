package main

import (
	"context"
	"log"
	"time"

	"github.com/jackc/pgx/v5"
)

// A schedule can follow the bookings: a backup starts bookingPause after the
// last thing entered, and bookingLimit after the first one not saved yet at the
// latest. Without anything new it runs once a week.
const (
	bookingPause = 15 * time.Minute
	bookingLimit = 2 * time.Hour
	weeklyRun    = "0 3 * * 0"
)

// savedBooks is how far an archive reaches: the moment the database was frozen
// for it, and where the chains of the audit log ended then. Each record takes
// its place in a chain as it is committed, so a later one lies behind that end.
type savedBooks struct {
	At     time.Time  `json:"at"`
	Chains []chainEnd `json:"chains"`
}

type chainEnd struct {
	Lane     string `json:"lane"`
	Position int64  `json:"position"`
	Digest   string `json:"digest"`
}

// enteredBooks is when something was entered that the last archive does not hold.
type enteredBooks struct {
	First time.Time `json:"first"`
	Last  time.Time `json:"last"`
}

func (e *enteredBooks) due() time.Time {
	pause, limit := e.Last.Add(bookingPause), e.First.Add(bookingLimit)
	if limit.Before(pause) {
		return limit
	}
	return pause
}

// bookingRun is the next run for what was entered since the last archive, zero
// without anything new. After a run of this schedule whose repeats failed as
// well, it waits a day.
func bookingRun(s backupSchedule, h backupHealth) time.Time {
	if !s.Bookings || h.New == nil {
		return time.Time{}
	}
	next := h.New.due()
	if h.Tries > len(backupRetryWaits) && h.LastAttempt != nil && h.LastAttempt.After(s.Since) {
		if later := h.LastAttempt.Add(24 * time.Hour); later.After(next) {
			return later
		}
	}
	return next
}

// booksOf reads how far an archive made in this transaction reaches. What was
// committed before the transaction began is in it.
func booksOf(ctx context.Context, tx pgx.Tx) (*savedBooks, error) {
	var saved savedBooks
	err := tx.QueryRow(ctx, `SELECT now(),jsonb_agg(jsonb_build_object('lane',lane,'position',position,'digest',encode(digest,'hex')) ORDER BY lane)
		FROM audit_chain_heads`).Scan(&saved.At, &saved.Chains)
	return &saved, err
}

// enteredSince says from when to when something was entered that an archive does
// not hold; nil without anything. Signing in, in every way it changes a table,
// the backups' own records and what the running transaction wrote do not count.
// known is false where the log is not the one the archive was made from, as after
// a restore of an earlier one. booksAlone counts only what goes into the books, by
// what a hold on them refuses: an account edited meanwhile leaves their figures alone.
func enteredSince(ctx context.Context, c *pgx.Conn, saved *savedBooks, booksAlone bool) (entered *enteredBooks, known bool, err error) {
	if saved == nil || len(saved.Chains) == 0 {
		return nil, false, nil
	}
	var first, last *time.Time
	err = c.QueryRow(ctx, `SELECT bool_and(h.upto IS NOT NULL),min(n.first),max(n.last)
		FROM (SELECT head.lane,(SELECT m.position FROM jsonb_to_recordset($1::jsonb) m(lane text,position bigint,digest text)
				WHERE m.lane=head.lane AND (m.position=0 OR EXISTS(SELECT FROM audit_seals s
					WHERE s.lane=m.lane AND s.position=m.position AND encode(s.digest,'hex')=m.digest))) AS upto
			FROM audit_chain_heads head) h
		LEFT JOIN LATERAL (SELECT min(a.at) AS first,max(a.at) AS last FROM audit_seals s JOIN audit a ON a.id=s.audit_id
			WHERE s.lane=h.lane AND s.position>h.upto AND a.entity_type IS NOT NULL
				AND a.xmin IS DISTINCT FROM pg_current_xact_id_if_assigned()::xid
				AND a.entity_type NOT IN ('sessions','devices','recovery_codes','backup_history','backup_schedule')
				AND NOT (a.entity_type='passkeys' AND a.action='UPDATE')
				AND NOT (a.entity_type='users' AND a.action='UPDATE' AND a.changes-'{last_login_at,otp_last,factor_due}'::text[]='{}')
				AND (NOT $2 OR a.entity_type IN (SELECT c.relname FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid WHERE t.tgname='hold_books'))) n ON true`,
		saved.Chains, booksAlone).Scan(&known, &first, &last)
	if err != nil || !known || first == nil || last == nil {
		return nil, known, err
	}
	return &enteredBooks{First: *first, Last: *last}, true, nil
}

// readEntered asks the database, for each schedule that follows the bookings,
// what its last archive does not hold. Without an archive of these books, all of
// them is new from the moment this is noticed. An S3 schedule that lost its
// settings is asked for too: it falls overdue.
func (b *backupWorker) readEntered(now time.Time) {
	if !b.ready.Load() {
		return
	}
	marks := map[string]*savedBooks{}
	b.mu.Lock()
	for _, target := range []string{"local", "s3"} {
		if b.state.Schedules[target].Bookings {
			marks[target] = b.state.Last[target].Saved
		} else {
			delete(b.entered, target)
		}
	}
	b.mu.Unlock()
	if len(marks) == 0 {
		return
	}
	ctx, cancel := context.WithTimeout(b.service, 10*time.Second)
	defer cancel()
	c, err := b.connect(ctx, b.db.Database)
	if err != nil {
		return
	}
	defer c.Close(ctx)
	for target, saved := range marks {
		entered, known, err := enteredSince(ctx, c, saved, false)
		if err != nil {
			log.Print("What was entered since the last backup could not be read from the database")
			return
		}
		b.mu.Lock()
		b.noteEntered(target, saved, entered, known, now)
		b.mu.Unlock()
	}
}

// noteEntered keeps what readEntered found, unless a job wrote an archive
// meanwhile. Call under mu.
func (b *backupWorker) noteEntered(target string, saved *savedBooks, entered *enteredBooks, known bool, now time.Time) {
	if b.state.Last[target].Saved != saved {
		return
	}
	if b.entered == nil {
		b.entered = map[string]*enteredBooks{}
	}
	switch {
	case known && entered == nil:
		delete(b.entered, target)
	case known:
		b.entered[target] = entered
	case b.entered[target] == nil:
		b.entered[target] = &enteredBooks{First: now, Last: now}
	}
}
