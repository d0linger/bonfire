package main

import (
	"context"
	"errors"
	"net/http"
	"regexp"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

// A bank statement is compared with a cashbook line by line (web/bank-compare.js). What was found is kept beside the
// bookings: the one a line stands for, or why it needs none. The next statement does not ask for the line again, and
// the cashbook says up to which day it was compared. The file itself is not kept.

var (
	fileDigest = regexp.MustCompile(`^[0-9a-f]{64}$`)
	// What a line is known by: a digest of all the bank says of it (lineMarks in web/bank-statement.js).
	lineMark = regexp.MustCompile(`^line:[0-9a-f]{32}$`)
	// Why a line needs no booking: cash from or to the till, between own accounts, several bookings together, or what the person knows.
	lineReason = regexp.MustCompile(`^(?:accounts|cash|other|several)$`)
)

// bankLine is what a line stands for: a booking, of this cashbook or of another workspace, or none for a reason.
type bankLine struct{ Mark, Event, Entry, Reason string }

// keptLine is one that was recorded, with the account its statement belongs to and the bank's own day and amount, by
// which another kind of file tells it. The amount is less than nothing where money went out.
type keptLine struct {
	bankLine
	Account, Day string
	Amount       int64
}

// bankStatement is a statement of which every line was settled. Open counts those that are not any more, as after their
// booking was deleted or given another amount, or taken back in another statement that has them too.
type bankStatement struct {
	Account, File, Since, Until string
	Lines, Open                 int
	By                          string
	At                          time.Time
}

// statementsCompared lists them for a cashbook, the one that reaches furthest first.
func statementsCompared(ctx context.Context, tx pgx.Tx, event string) ([]bankStatement, error) {
	rows, err := tx.Query(ctx, `SELECT b.account,b.file,b.since::text,b.until::text,cardinality(b.marks),
			(SELECT count(*)::int FROM unnest(b.marks) AS m(mark) WHERE NOT EXISTS(SELECT FROM bank_lines l WHERE l.event=b.event AND l.mark=m.mark)),`+accountLabel+`,b.recorded_at
		FROM bank_statements b JOIN users u ON u.name=b.recorded_by WHERE b.event=$1 ORDER BY b.until DESC,b.since,b.file`, event)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[bankStatement])
}

// bankLines gives what was recorded for the lines of a cashbook's statements, and the bookings that stand for a line
// of a cashbook before or after it: around the turn of the year a statement may reach into both.
func (a *app) bankLines(ctx context.Context, _ http.ResponseWriter, r *http.Request) (any, error) {
	tx, err := a.db.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	d, err := workspaceAccess(ctx, tx, r, r.URL.Query().Get("event"), true)
	if err != nil {
		return nil, err
	}
	if !keepsBooks(d.Role) {
		return nil, problem{403, bookkeepOnly}
	}
	var found struct {
		Lines, Elsewhere []keptLine
		Statements       []bankStatement
	}
	for query, list := range map[string]*[]keptLine{
		"event=$1": &found.Lines, "event<>$1 AND entry IS NOT NULL": &found.Elsewhere,
	} {
		rows, err := tx.Query(ctx, `SELECT mark,coalesce(booked_in::text,''),coalesce(entry,''),coalesce(reason,''),account,day::text,amount FROM bank_lines WHERE `+query, d.Event)
		if err != nil {
			return nil, err
		}
		if *list, err = pgx.CollectRows(rows, pgx.RowToStructByPos[keptLine]); err != nil {
			return nil, err
		}
	}
	if found.Statements, err = statementsCompared(ctx, tx, d.Event); err != nil {
		return nil, err
	}
	return found, tx.Commit(ctx)
}

// lineBooking is the booking entered for a line of a statement: one like any other, that can be corrected, moved and deleted.
type lineBooking struct {
	Mark, Target, Kind string
	Data               data
}

// settledLine is one a page decided, with the bank's own day and amount, and with what it stood for there: nothing, a
// booking with its workspace, or a reason.
type settledLine struct {
	bankLine
	Day    string
	Amount int64
	Was    string
}

// standsFor is that of a line, as Was names it.
func (l bankLine) standsFor() string {
	if l.Entry != "" {
		return l.Event + " " + l.Entry
	}
	return l.Reason
}

// bankComparison is what a page found in one statement. Settled has the lines decided since the last request; one that
// stands for nothing is open again. A line of a cashbook that keeps accounts has two marks, as it may have been settled
// before it kept them. Bookings are entered for lines nothing stands for, with the day and amount the bank states and
// together with what they stand for or not at all. Marks has every line of the file in this year once none of them is
// open any more, and nothing before.
type bankComparison struct {
	Event, Account, File, Since, Until string
	Settled                            []settledLine
	Bookings                           []lineBooking
	Marks                              []string
}

// What a page shows may have changed since: somebody else settled a line, or deleted its booking.
var errLineChanged = problem{409, "One of these lines was booked or settled meanwhile. Check the lines again."}

func (q bankComparison) valid() bool {
	if !fileDigest.MatchString(q.File) || !date(q.Since) || !date(q.Until) || q.Since > q.Until || len(q.Settled) > 4000 || len(q.Bookings) > 256 || len(q.Marks) > 2000 {
		return false
	}
	return !slices.ContainsFunc(q.Bookings, func(b lineBooking) bool {
		return !lineMark.MatchString(b.Mark) || !idPattern.MatchString(b.Target) || b.Kind != "income" && b.Kind != "expense"
	}) && !slices.ContainsFunc(q.Marks, func(mark string) bool {
		return !lineMark.MatchString(mark)
	}) && !slices.ContainsFunc(q.Settled, func(l settledLine) bool {
		booked := l.Entry != "" && l.Reason == "" && idPattern.MatchString(l.Event)
		none := l.Entry == "" && l.Event == "" && (l.Reason == "" || lineReason.MatchString(l.Reason))
		return !lineMark.MatchString(l.Mark) || !date(l.Day) || !booked && !none
	})
}

// compareBank keeps what was found in a statement.
func (a *app) compareBank(ctx context.Context, _ http.ResponseWriter, r *http.Request) (any, error) {
	var q bankComparison
	if err := read(r, &q); err != nil {
		return nil, err
	}
	return a.besideBooks(ctx, r, q.Event, func(tx pgx.Tx, d device) error { return q.store(ctx, tx, &d) })
}

// withEntry keeps it together with a booking that was entered for a line in a form of its own (syncEvent), or neither:
// somebody else may have booked that line meanwhile.
func (q bankComparison) withEntry(ctx context.Context, tx pgx.Tx, d *device) error {
	if !d.Online || !keepsBooks(d.Role) {
		return problem{403, bookkeepOnly}
	}
	return q.store(ctx, tx, d)
}

// store keeps it for the cashbook the device is in.
func (q bankComparison) store(ctx context.Context, tx pgx.Tx, d *device) error {
	if !q.valid() {
		return fail("Invalid input.")
	}
	var general, within, account bool
	if err := tx.QueryRow(ctx, `SELECT general_ledger,$2::date>=starts AND $3::date<=ends,
			CASE WHEN accounts THEN EXISTS(SELECT FROM entries WHERE event=$1 AND id=$4 AND kind='account') ELSE $4='' END
		FROM events WHERE id=$1`, d.Event, q.Since, q.Until, q.Account).Scan(&general, &within, &account); err != nil {
		return err
	}
	if !general || !within {
		return fail("A bank statement is compared with the general cashbook of its fiscal year.")
	}
	if !account {
		return fail("Choose the account the statement belongs to.")
	}
	changed, err := q.keep(ctx, tx, d)
	if err != nil || !changed {
		return err
	}
	action := "Zeilen eines Kontoauszugs geklärt"
	if len(q.Marks) > 0 {
		action = "Kontoauszug verglichen"
	}
	return audit(ctx, tx, d.Event, d.User, action, q.Until)
}

// moveLines lets the line of a statement go on with its booking that was moved to another workspace, where it bears
// another ID. Back in the cashbook on another account than the line's, it does not stand for it.
func moveLines(ctx context.Context, tx pgx.Tx, event, entry, to, as string) error {
	_, err := tx.Exec(ctx, `DELETE FROM bank_lines l USING entries e WHERE l.booked_in=$1 AND l.entry=$2 AND e.event=$3 AND e.id=$4
		AND NOT booking_fits_line(e.event,e.data,l.event,l.account,l.amount)`, event, entry, to, as)
	if err == nil {
		_, err = tx.Exec(ctx, "UPDATE bank_lines SET booked_in=$3,entry=$4 WHERE booked_in=$1 AND entry=$2", event, entry, to, as)
	}
	return err
}

// book enters the bookings for lines nothing stands for yet. Asked for once more, as after a lost answer, they are not
// entered twice: the line is settled by then.
func (q bankComparison) book(ctx context.Context, tx pgx.Tx, d *device) error {
	if len(q.Bookings) == 0 {
		return nil
	}
	for _, b := range q.Bookings {
		free, err := bankLineFree(ctx, tx, d.Event, op{Target: b.Target, Data: data{Fields: map[string]string{"bankMark": b.Mark}}})
		if err == nil && !free {
			err = errLineChanged
		}
		if err == nil {
			err = accept(ctx, tx, d, op{ID: uuid(), Target: b.Target, Kind: b.Kind, Data: b.Data})
		}
		if err != nil {
			return err
		}
	}
	_, err := tx.Exec(ctx, "UPDATE devices SET last_seq=$1,last_seen=now() WHERE id=$2", d.Last, d.ID)
	return err
}

// current refuses a decision about a line that stands for something else by now than the page that made it showed, so
// that two windows do not book one line twice or undo each other. The same decision once more, as after a lost answer,
// undoes nothing, and neither does one about a line that stands for nothing by now: its booking is gone, or somebody
// took back what it stood for.
func (q bankComparison) current(ctx context.Context, tx pgx.Tx, event string) error {
	var marks, were, are []string
	for _, line := range q.Settled {
		marks, were, are = append(marks, line.Mark), append(were, line.Was), append(are, line.standsFor())
	}
	var changed bool
	err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT FROM unnest($2::text[],$3::text[],$4::text[]) AS q(mark,was,now) JOIN bank_lines l ON l.event=$1 AND l.mark=q.mark
		WHERE coalesce(l.booked_in||' '||l.entry,l.reason) NOT IN (q.was,q.now))`, event, marks, were, are).Scan(&changed)
	if err == nil && changed {
		err = errLineChanged
	}
	return err
}

// unchanged refuses a booking that was deleted, or corrected to another amount or account than the bank's, since the page
// showed it. It stays as it is until the line is stored: a correction after that opens the line again (open_bank_line).
// Whatever changes both locks the booking first.
func (q bankComparison) unchanged(ctx context.Context, tx pgx.Tx, event string) error {
	var events, entries []string
	var amounts []int64
	for _, line := range q.Settled {
		if line.Entry != "" {
			events, entries, amounts = append(events, line.Event), append(entries, line.Entry), append(amounts, line.Amount)
		}
	}
	rows, err := tx.Query(ctx, `SELECT booking_fits_line(e.event,e.data,$4,$5,q.amount) FROM unnest($1::text[],$2::text[],$3::bigint[]) AS q(event,entry,amount)
		JOIN entries e ON e.event=q.event::uuid AND e.id=q.entry ORDER BY e.event,e.id FOR SHARE OF e`, events, entries, amounts, event, q.Account)
	if err != nil {
		return err
	}
	same, err := pgx.CollectRows(rows, pgx.RowTo[bool])
	if err == nil && len(same) < len(entries) {
		err = problem{410, "A booking was deleted meanwhile. Check the lines again."}
	} else if err == nil && slices.Contains(same, false) {
		err = errLineChanged
	}
	return err
}

// keep stores the lines with their bookings and the statement, and tells whether that changed anything.
func (q bankComparison) keep(ctx context.Context, tx pgx.Tx, d *device) (bool, error) {
	err := q.unchanged(ctx, tx, d.Event)
	if err == nil {
		err = q.current(ctx, tx, d.Event)
	}
	if err != nil {
		return false, err
	}
	var open, marks, days, events, entries, reasons []string
	var amounts []int64
	settled := slices.Clone(q.Settled)
	for _, b := range q.Bookings {
		line := settledLine{bankLine: bankLine{Mark: b.Mark, Event: d.Event, Entry: b.Target}, Day: b.Data.Date}
		if b.Data.Amount != nil {
			line.Amount = *b.Data.Amount
		}
		if b.Kind == "expense" {
			line.Amount = -line.Amount
		}
		settled = append(settled, line)
	}
	for _, line := range settled {
		if line.Entry == "" && line.Reason == "" {
			open = append(open, line.Mark)
			continue
		}
		marks, days, amounts = append(marks, line.Mark), append(days, line.Day), append(amounts, line.Amount)
		events, entries, reasons = append(events, line.Event), append(entries, line.Entry), append(reasons, line.Reason)
	}
	var changed int64
	run := func(sql string, args ...any) error {
		done, err := tx.Exec(ctx, sql, args...)
		changed += done.RowsAffected()
		return err
	}
	err = run("DELETE FROM bank_lines WHERE event=$1 AND mark=ANY($2)", d.Event, open)
	if err == nil {
		err = q.book(ctx, tx, d)
	}
	if err == nil {
		// A mark has its day and amount in it: those never change.
		err = run(`INSERT INTO bank_lines(event,mark,account,day,amount,booked_in,entry,reason,recorded_by)
			SELECT $1,l.mark,$2,l.day::date,l.amount,nullif(l.event,'')::uuid,nullif(l.entry,''),nullif(l.reason,''),$3
			FROM unnest($4::text[],$5::text[],$6::bigint[],$7::text[],$8::text[],$9::text[]) AS l(mark,day,amount,event,entry,reason)
			ON CONFLICT (event,mark) DO UPDATE SET account=excluded.account,booked_in=excluded.booked_in,entry=excluded.entry,reason=excluded.reason,recorded_by=excluded.recorded_by,recorded_at=clock_timestamp()
			WHERE (bank_lines.account,bank_lines.booked_in,bank_lines.entry,bank_lines.reason) IS DISTINCT FROM (excluded.account,excluded.booked_in,excluded.entry,excluded.reason)`,
			d.Event, q.Account, d.User, marks, days, amounts, events, entries, reasons)
	}
	if err == nil && len(q.Marks) > 0 {
		var settled bool
		if err = tx.QueryRow(ctx, `SELECT NOT EXISTS(SELECT FROM unnest($2::text[]) AS m(mark) WHERE NOT EXISTS(SELECT FROM bank_lines l WHERE l.event=$1 AND l.mark=m.mark))`,
			d.Event, q.Marks).Scan(&settled); err == nil && !settled {
			err = errLineChanged
		}
	}
	if err == nil && len(q.Marks) > 0 {
		err = run(`INSERT INTO bank_statements(event,account,file,since,until,marks,recorded_by) VALUES($1,$2,$3,$4,$5,$6,$7)
			ON CONFLICT (event,account,file) DO UPDATE SET since=excluded.since,until=excluded.until,marks=excluded.marks,recorded_by=excluded.recorded_by,recorded_at=clock_timestamp()
			WHERE $8 OR (bank_statements.since,bank_statements.until,bank_statements.marks) IS DISTINCT FROM (excluded.since,excluded.until,excluded.marks)`,
			d.Event, q.Account, q.File, q.Since, q.Until, q.Marks, d.User, changed > 0)
	}
	if refused := (*pgconn.PgError)(nil); errors.As(err, &refused) {
		switch refused.Code {
		case "23505":
			err = problem{409, "Another line stands for one of these bookings already. Check the lines again."}
		case "21000":
			err = fail("Invalid input.") // One line twice.
		}
	}
	return changed > 0, err
}
