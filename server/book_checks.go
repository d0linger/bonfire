package main

import (
	"context"
	"errors"
	"log"
	"maps"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"sync/atomic"
	"time"

	"github.com/jackc/pgx/v5"
)

// A moment after the last change the app notes what every book adds up to. A check
// calculates the same figures again: right after an update, before anybody enters
// something, and every night. What an update changed by mistake shows, and so does
// anything that changed though nobody entered it. Each closed book also has to add
// up to what its closing approved, and each balance is calculated a second time by
// other code. A difference that was not there before keeps the books read-only
// (hold_books in migration 074) until an administrator accepts the figures, or
// until a later check finds them as they were.
const (
	// booksHeld is what the database refuses a change with meanwhile.
	booksHeld = "BF001"

	bookCheckLimit = 5 * time.Minute
	// bookCheckRetry is how long a check that could not be completed waits.
	bookCheckRetry = 10 * time.Minute
	// The figures are noted once nothing was entered for a minute, or after ten.
	bookNotePause = time.Minute
	bookNoteLimit = 10 * time.Minute
)

// bookWatch is what the app keeps in mind of its checks.
type bookWatch struct {
	// program is what calculates here (bookProgram), empty where nothing can.
	program string
	// written is the last check this app wrote. A later one by another program comes
	// from a second app on the same database.
	written atomic.Int64
	// retry is when the next attempt may start; only maintainBookChecks uses it.
	retry time.Time
	// failed is when the last attempt came to nothing, zero once one succeeds.
	failed atomic.Int64
}

// bookNote is what every book added up to at the last change.
type bookNote struct {
	savedBooks
	Release, Program string
	Figures          calculatedBooks
}

func readBookNote(ctx context.Context, tx pgx.Tx) (*bookNote, error) {
	var n bookNote
	err := tx.QueryRow(ctx, "SELECT at,chains,release,program,figures FROM book_figures").Scan(&n.At, &n.Chains, &n.Release, &n.Program, &n.Figures)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	return &n, err
}

// moveBookMark ends an upgrade: what that wrote into the audit log itself does not
// count as entered, so the note goes on from behind it, unless somebody entered
// something since. What goes wrong here costs the comparison, never the upgrade.
func moveBookMark(ctx context.Context, tx pgx.Tx) {
	if err := pgx.BeginFunc(ctx, tx, func(apart pgx.Tx) error {
		// The upgrade's lines take their places in the chains now, not at the commit,
		// and nobody else's come in between.
		if _, err := apart.Exec(ctx, "SET CONSTRAINTS audit_seal IMMEDIATE; SET CONSTRAINTS audit_seal DEFERRED; SELECT FROM audit_chain_heads ORDER BY lane FOR UPDATE"); err != nil {
			return err
		}
		note, err := readBookNote(ctx, apart)
		if err != nil || note == nil {
			return err
		}
		entered, known, err := enteredSince(ctx, apart.Conn(), &note.savedBooks, true)
		if err != nil || !known || entered != nil {
			return err
		}
		end, err := booksOf(ctx, apart)
		if err != nil {
			return err
		}
		_, err = apart.Exec(ctx, "UPDATE book_figures SET chains=$1", end.Chains)
		return err
	}); err != nil {
		log.Printf("the books cannot be compared after this upgrade (%T)", err)
	}
}

// bookDifference is a figure that is not what it should be.
type bookDifference struct {
	ID, Name, Year  string
	General, Closed bool
	// Figure is one of rules in web/balances.js, or "result". "missing" and "added"
	// speak of the whole workspace, "log" of the audit log.
	Figure string
	// Against is what it was compared with: "before" (the note), "closing" (what a
	// closing approved) or "again" (the server's own calculation).
	Against     string
	Before, Now *int64
}

// key tells a difference from others. With the two calculations of a balance that
// is their distance, as every booking moves both.
func (d bookDifference) key() string {
	before, now := d.Before, d.Now
	if d.Against == "again" {
		distance := *now - *before
		before, now = nil, &distance
	}
	key := []string{d.ID, d.Figure, d.Against}
	for _, n := range []*int64{before, now} {
		if n == nil {
			key = append(key, "")
		} else {
			key = append(key, strconv.FormatInt(*n, 10))
		}
	}
	return strings.Join(key, "|")
}

func (b checkedBook) differs(figure, against string, before, now *int64) bookDifference {
	return bookDifference{b.ID, b.Name, b.Year, b.General, b.Closed, figure, against, before, now}
}

// workspaces are the books without the approved periods, which are checked against
// their closing alone.
func (c calculatedBooks) workspaces() calculatedBooks {
	c.Books = slices.DeleteFunc(slices.Clone(c.Books), func(b checkedBook) bool { return b.period })
	return c
}

// sinceNote compares the figures with those noted before. changed names the
// figures that follow another rule since, on purpose, and are not compared.
func sinceNote(before, now calculatedBooks) (differences []bookDifference, changed []string) {
	differences = []bookDifference{}
	compared := []string{}
	for _, figure := range slices.Sorted(maps.Keys(now.Rules)) {
		if rule, known := before.Rules[figure]; known && rule == now.Rules[figure] {
			compared = append(compared, figure)
		} else if known {
			changed = append(changed, figure)
		}
	}
	noted := map[string]checkedBook{}
	for _, b := range before.Books {
		noted[b.ID] = b
	}
	for _, b := range now.Books {
		was, known := noted[b.ID]
		if !known {
			differences = append(differences, b.differs("added", "before", nil, nil))
			continue
		}
		delete(noted, b.ID)
		for _, figure := range compared {
			if !sameAmount(was.Figures[figure], b.Figures[figure]) {
				differences = append(differences, b.differs(figure, "before", was.Figures[figure], b.Figures[figure]))
			}
		}
	}
	for _, b := range before.Books {
		if _, gone := noted[b.ID]; gone {
			differences = append(differences, b.differs("missing", "before", nil, nil))
		}
	}
	return differences, changed
}

// inThemselves checks each book for itself: against its closing, and its balance
// against the server's own calculation.
func inThemselves(now calculatedBooks) (differences []bookDifference) {
	for _, b := range now.Books {
		approved := []string{"bookings", "opening", "income", "expenses", "balance", "counted"}
		if b.period {
			// Its entries can lie in several workspaces, whose balances make no sum.
			approved = []string{"bookings", "income", "expenses"}
		}
		for _, figure := range approved {
			if b.approved != nil && !sameAmount(b.approved[figure], b.Figures[figure]) {
				differences = append(differences, b.differs(figure, "closing", b.approved[figure], b.Figures[figure]))
			}
		}
		if balance := b.Figures["balance"]; !b.period && balance != nil && *balance != b.twice {
			differences = append(differences, b.differs("balance", "again", &b.twice, balance))
		}
	}
	return differences
}

// comparedBooks are kept with the check of an update and with one that found a
// difference, to list every figure. Without Before nothing could be compared.
type comparedBooks struct {
	Since   *time.Time    `json:",omitempty"`
	Release string        `json:",omitempty"`
	Updated bool          `json:",omitempty"`
	Before  []checkedBook `json:",omitempty"`
	Now     []checkedBook `json:",omitempty"`
	// Changed are the figures this release calculates in another way on purpose.
	Changed []string `json:",omitempty"`
}

// bookCheck is a check as it is kept; By is empty for one by itself.
type bookCheck struct {
	ID          int64
	Kind        string
	At          time.Time
	By          string
	Release     string
	Outcome     string
	Comparison  string
	Figures     comparedBooks
	Differences []bookDifference
	Holds       bool
	DecidedAt   *time.Time
	DecidedBy   string
}

// open says that the check waits for an administrator's decision.
func (c *bookCheck) open() bool { return c != nil && c.Outcome == "different" && c.DecidedAt == nil }

// lastBookChecks are the last check and the last one of an update, which can be
// the same.
func lastBookChecks(ctx context.Context, db rowSource) (last, update *bookCheck, err error) {
	rows, err := db.Query(ctx, `SELECT c.id,c.kind,c.at,coalesce((SELECT `+accountLabel+` FROM users u WHERE u.name=c.username),''),c.release,c.outcome,c.comparison,
		c.figures,c.differences,c.holds,c.decided_at,coalesce((SELECT `+accountLabel+` FROM users u WHERE u.name=c.decided_by),'') FROM book_checks c
		WHERE c.id IN (SELECT max(id) FROM book_checks UNION SELECT max(id) FROM book_checks WHERE kind='update') ORDER BY c.id DESC`)
	if err != nil {
		return nil, nil, err
	}
	checks, err := pgx.CollectRows(rows, pgx.RowToAddrOfStructByPos[bookCheck])
	if err != nil || len(checks) == 0 {
		return nil, nil, err
	}
	return checks[0], checks[len(checks)-1], nil
}

// bookCheckTurn is when the check of the night last had its turn, at 04:10 in
// Vienna, after the backup and an update of the night.
func bookCheckTurn(now time.Time) time.Time {
	return viennaTurn(now, 4, 10)
}

// viennaTurn is when the clock in Vienna last showed a time of the night.
func viennaTurn(now time.Time, hour, minute int) time.Time {
	day := now.In(viennaZone())
	turn := time.Date(day.Year(), day.Month(), day.Day(), hour, minute, 0, 0, day.Location())
	if turn.After(now) {
		turn = turn.AddDate(0, 0, -1)
	}
	return turn
}

// bookCheckDue is the kind of the check that is due, or "". note says that the
// figures are to be noted, without a check: not while a difference holds the
// books, as the note stays what it was until then.
func (a *app) bookCheckDue(ctx context.Context, tx pgx.Tx, now time.Time) (kind string, note bool, err error) {
	var held bool
	// A check from the future comes from a clock that was wrong and counts for nothing.
	err = tx.QueryRow(ctx, `SELECT CASE WHEN coalesce((SELECT program<>$1 AND ($2=0 OR id<$2) FROM book_checks ORDER BY id DESC LIMIT 1),true) THEN 'update'
		WHEN NOT EXISTS(SELECT FROM book_checks WHERE at BETWEEN $3 AND $4) THEN 'night' ELSE '' END,books_held() IS NOT NULL`,
		a.books.program, a.books.written.Load(), bookCheckTurn(now), now).Scan(&kind, &held)
	if err != nil || kind != "" || held {
		return kind, false, err
	}
	noted, err := readBookNote(ctx, tx)
	if err != nil || noted == nil {
		return "", true, err
	}
	entered, _, err := enteredSince(ctx, tx.Conn(), &noted.savedBooks, true)
	return "", entered != nil && (now.Sub(entered.Last) >= bookNotePause || now.Sub(entered.First) >= bookNoteLimit), err
}

// checkBooks calculates all figures, keeps what a check of the given kind finds,
// and notes the figures. While a difference holds the books the note stays what it
// was, so that a later release is compared with the figures from before as well.
func (a *app) checkBooks(ctx context.Context, tx pgx.Tx, now time.Time, kind, by string) error {
	note, err := readBookNote(ctx, tx)
	if err != nil {
		return err
	}
	end, err := booksOf(ctx, tx)
	if err != nil {
		return err
	}
	books, err := calculateBooks(ctx, tx)
	if err != nil {
		return err
	}
	if kind != "" {
		if err = a.keepBookCheck(ctx, tx, now, kind, by, note, books); err != nil {
			return err
		}
	}
	_, err = tx.Exec(ctx, `INSERT INTO book_figures(at,release,program,chains,figures) SELECT $1,$2,$3,$4,$5 WHERE books_held() IS NULL
		ON CONFLICT (scope) DO UPDATE SET at=EXCLUDED.at,release=EXCLUDED.release,program=EXCLUDED.program,chains=EXCLUDED.chains,figures=EXCLUDED.figures`,
		now, release(), a.books.program, end.Chains, books.workspaces())
	return err
}

func (a *app) keepBookCheck(ctx context.Context, tx pgx.Tx, now time.Time, kind, by string, note *bookNote, books calculatedBooks) error {
	last, _, err := lastBookChecks(ctx, tx)
	if err != nil {
		return err
	}
	comparison, found, figures := "first", []bookDifference{}, comparedBooks{Now: books.workspaces().Books}
	if note != nil {
		entered, continued, err := enteredSince(ctx, tx.Conn(), &note.savedBooks, true)
		if err != nil {
			return err
		}
		if entered == nil {
			comparison = "compared"
			found, figures.Changed = sinceNote(note.Figures, books.workspaces())
			figures.Since, figures.Release, figures.Updated, figures.Before = &note.At, note.Release, note.Program != a.books.program, note.Figures.Books
			if !continued {
				found = append(found, bookDifference{Figure: "log", Against: "before"})
			}
		} else {
			comparison = "entered"
			if last.open() {
				// Nothing is left to compare it with, so what was found stays.
				figures = last.Figures
				found = slices.DeleteFunc(slices.Clone(last.Differences), func(d bookDifference) bool { return d.Against != "before" })
			}
		}
	}
	accepted, err := acceptedDifferences(ctx, tx)
	if err != nil {
		return err
	}
	for _, d := range inThemselves(books) {
		if !accepted[d.key()] {
			found = append(found, d)
		}
	}
	// What the first check of an installation finds was there before anybody looked.
	// It is shown, but keeps nobody from working: not in the nights after, nor once a
	// later difference that did is gone again.
	var before []bookDifference
	err = tx.QueryRow(ctx, "SELECT differences FROM book_checks WHERE NOT holds ORDER BY id DESC LIMIT 1").Scan(&before)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return err
	}
	shown := map[string]bool{}
	for _, d := range before {
		shown[d.key()] = true
	}
	holds := last != nil && slices.ContainsFunc(found, func(d bookDifference) bool { return !shown[d.key()] })
	outcome := "same"
	if len(found) > 0 {
		outcome = "different"
		log.Printf("a check of the books found %d figures that differ", len(found))
	} else if kind == "night" {
		figures = comparedBooks{}
	}
	var id int64
	err = tx.QueryRow(ctx, `INSERT INTO book_checks(kind,at,username,release,program,outcome,comparison,figures,differences,holds)
		VALUES($1,$2,nullif($3,''),$4,$5,$6,$7,$8,$9,$10) RETURNING id`, kind, now, by, release(), a.books.program, outcome, comparison, figures, found, holds).Scan(&id)
	if err == nil {
		a.books.written.Store(id)
	}
	return err
}

// acceptedDifferences are those an administrator accepted. One against a closing or
// the second calculation is found by every check from then on, and stays quiet.
func acceptedDifferences(ctx context.Context, tx pgx.Tx) (map[string]bool, error) {
	rows, err := tx.Query(ctx, "SELECT differences FROM book_checks WHERE decided_at IS NOT NULL")
	if err != nil {
		return nil, err
	}
	decided, err := pgx.CollectRows(rows, pgx.RowTo[[]bookDifference])
	accepted := map[string]bool{}
	for _, d := range slices.Concat(decided...) {
		accepted[d.key()] = true
	}
	return accepted, err
}

// bookCheckFree keeps other checks out until tx ends, also those of a second app.
func bookCheckFree(ctx context.Context, tx pgx.Tx) (free bool, err error) {
	err = tx.QueryRow(ctx, "SELECT pg_try_advisory_xact_lock(hashtextextended('book-check',0))").Scan(&free)
	if err == nil {
		// A request has less time than a check of large books may take.
		_, err = tx.Exec(ctx, "SELECT set_config('statement_timeout',$1,true)", strconv.FormatInt(bookCheckLimit.Milliseconds(), 10))
	}
	return free, err
}

// prepareBookChecks finds out what calculates here, before the first request.
func (a *app) prepareBookChecks() {
	program, err := bookProgram()
	if err != nil {
		log.Printf("the books are not checked, as nothing here can calculate them (%T)", err)
		a.books.failed.Store(time.Now().Unix())
	}
	a.books.program = program
}

// maintainBookChecks compares right at the start and looks every minute what is due.
// The start does not wait for it: what a check compares is read in its first moment,
// and an entry even before that only costs this one comparison.
func (a *app) maintainBookChecks(ctx context.Context) {
	if a.books.program == "" {
		return
	}
	tick := time.NewTicker(time.Minute)
	defer tick.Stop()
	for {
		if err := a.watchBooks(ctx, time.Now()); err != nil && ctx.Err() == nil {
			log.Printf("check of the books failed: %v", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}

// watchBooks does what is due. A check that fails says nothing about the books: it
// is tried again, and the pages say when the last one failed.
func (a *app) watchBooks(ctx context.Context, now time.Time) (err error) {
	if now.Before(a.books.retry) {
		return nil
	}
	defer func() {
		a.books.retry = time.Time{}
		if err != nil {
			a.books.retry = now.Add(bookCheckRetry)
			a.books.failed.Store(now.Unix())
		}
	}()
	limited, cancel := context.WithTimeout(ctx, bookCheckLimit)
	defer cancel()
	tx, err := a.db.BeginTx(limited, pgx.TxOptions{IsoLevel: pgx.RepeatableRead})
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if free, err := bookCheckFree(limited, tx); err != nil || !free {
		return err
	}
	kind, note, err := a.bookCheckDue(limited, tx, now)
	if err != nil || kind == "" && !note {
		return err
	}
	if err = a.checkBooks(limited, tx, now, kind, ""); err != nil {
		return err
	}
	if err = tx.Commit(limited); err == nil {
		a.books.failed.Store(0)
	}
	return err
}

// openBooks is what the overview says of a difference nobody has decided on. A
// reading account may not open every workspace: it learns that nothing can be
// changed, not where the difference is.
type openBooks struct {
	At          time.Time
	Updated     bool
	Holds       bool
	Differences []bookDifference `json:",omitempty"`
}

func (a *app) openBooks(ctx context.Context, role string) (*openBooks, error) {
	last, _, err := lastBookChecks(ctx, a.db)
	if err != nil || !last.open() || !last.Holds && !keepsBooks(role) {
		return nil, err
	}
	open := &openBooks{At: last.At, Updated: last.Figures.Updated, Holds: last.Holds}
	if keepsBooks(role) {
		open.Differences = last.Differences
	}
	return open, nil
}

// bookChecks tells what the last checks found.
func (a *app) bookChecks(ctx context.Context, _ http.ResponseWriter, r *http.Request) (any, error) {
	_, role, err := a.auth(ctx, r)
	if err == nil && !keepsBooks(role) {
		err = problem{403, "Write access is required."}
	}
	if err != nil {
		return nil, err
	}
	last, update, err := lastBookChecks(ctx, a.db)
	if err != nil {
		return nil, err
	}
	out := map[string]any{"Last": last, "Update": update}
	if failed := a.books.failed.Load(); failed > 0 {
		out["Failed"] = time.Unix(failed, 0).UTC()
	}
	return out, nil
}

// startBookCheck is the check an administrator asks for. It answers with what is
// open after it, as the overview gets it.
func (a *app) startBookCheck(ctx context.Context, _ http.ResponseWriter, r *http.Request) (any, error) {
	user, role, err := a.auditAccess(ctx, r, false)
	if err != nil {
		return nil, err
	}
	if a.books.program == "" {
		return nil, problem{503, "The figures could not be calculated."}
	}
	tx, err := a.db.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead})
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	if free, err := bookCheckFree(ctx, tx); err != nil {
		return nil, err
	} else if !free {
		return nil, problem{409, "The books are being checked already. Try again in a moment."}
	}
	now := time.Now().UTC()
	kind, _, err := a.bookCheckDue(ctx, tx, now)
	if err != nil {
		return nil, err
	}
	if kind == "" {
		kind = "night"
	}
	if err = a.checkBooks(ctx, tx, now, kind, user); err != nil {
		return nil, err
	}
	if err = tx.Commit(ctx); err != nil {
		return nil, err
	}
	a.books.failed.Store(0)
	return a.openBooks(ctx, role)
}

type bookDecision struct {
	ID                            int64
	Reason, CurrentPassword, Code string
}

// decideBookCheck lets an administrator accept the figures as they are now. The
// books open again, and the next note starts from them.
func (a *app) decideBookCheck(ctx context.Context, _ http.ResponseWriter, r *http.Request) (any, error) {
	var q bookDecision
	if err := read(r, &q); err != nil {
		return nil, err
	}
	if trimmed(q.Reason) == "" {
		return nil, fail("Say why the figures are right as they are now.")
	}
	tx, err := a.db.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(context.Background())
	if err = requireSession(ctx, tx, r, true); err != nil {
		return nil, err
	}
	actor, err := accountManager(ctx, tx, r, true)
	if err != nil {
		return nil, err
	}
	if err = a.verifyAdminProof(ctx, tx, r, q.CurrentPassword, q.Code); err != nil {
		return nil, err
	}
	// A check that runs ends first, so the decision is about the last one.
	if _, err = tx.Exec(ctx, "SELECT pg_advisory_xact_lock(hashtextextended('book-check',0))"); err != nil {
		return nil, err
	}
	tag, err := tx.Exec(ctx, `UPDATE book_checks SET decided_at=clock_timestamp(),decided_by=$2
		WHERE id=$1 AND id=(SELECT max(id) FROM book_checks) AND outcome='different' AND decided_at IS NULL`, q.ID, actor)
	if err != nil {
		return nil, err
	}
	if tag.RowsAffected() != 1 {
		return nil, problem{409, "Another check or decision came in between. Look at the figures again."}
	}
	if _, err = tx.Exec(ctx, "DELETE FROM book_figures"); err != nil {
		return nil, err
	}
	if err = auditDecision(ctx, tx, "", actor, "Abweichende Summen angenommen · "+auditWithheld, strconv.FormatInt(q.ID, 10), q.Reason); err != nil {
		return nil, err
	}
	return nil, tx.Commit(ctx)
}
