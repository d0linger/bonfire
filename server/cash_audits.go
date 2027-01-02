package main

import (
	"cmp"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"maps"
	"net/http"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"
)

// The brigade's auditors compare the cashbook with its receipts and recommend to discharge the
// treasurer. What they stated is kept together with the books as they were, so the page can tell
// later which booking was changed, deleted or entered since.

// auditedKinds are the entries a cash audit covers: every movement, and the balance it began with.
var auditedKinds = append(slices.Clone(journalKinds), "opening")

// auditedBooking is a booking as it was. Number is its number in the journal; Receipts has the
// revision of each of its receipts, those of the invoice or the receivable it settles included.
type auditedBooking struct {
	ID                string
	Revision, Number  int64
	Kind, Date, Label string
	Amount            int64
	Receipts          map[string]int64 `json:",omitempty"`
}

// numberedBooks gives all entries of a workspace a cash audit covers, in the order of their numbers.
func numberedBooks(entries []row) []auditedBooking {
	receipts := map[string]map[string]int64{}
	var numbered []row
	for _, r := range entries {
		switch {
		case r.Kind == "attachment":
			if receipts[r.Data.Reference] == nil {
				receipts[r.Data.Reference] = map[string]int64{}
			}
			receipts[r.Data.Reference][r.ID] = r.Revision
		case r.Data.Amount != nil && r.Kind != "wallet-link":
			numbered = append(numbered, r)
		}
	}
	slices.SortFunc(numbered, func(a, b row) int {
		return cmp.Or(cmp.Compare(a.Data.Date, b.Data.Date), cmp.Compare(a.Data.PostingOrder, b.Data.PostingOrder), cmp.Compare(a.ID, b.ID))
	})
	books := []auditedBooking{}
	for i, r := range numbered {
		if !slices.Contains(auditedKinds, r.Kind) {
			continue
		}
		booking := auditedBooking{r.ID, r.Revision, int64(i + 1), r.Kind, r.Data.Date, r.Data.Label, *r.Data.Amount, map[string]int64{}}
		papers := []string{r.ID, r.Data.Fields["bill"]}
		if r.Kind == "payment" {
			papers = append(papers, r.Data.Reference)
		}
		for _, paper := range papers {
			if paper != "" {
				maps.Copy(booking.Receipts, receipts[paper])
			}
		}
		books = append(books, booking)
	}
	return books
}

// booksUntil gives those up to a day.
func booksUntil(entries []row, day string) []auditedBooking {
	return slices.DeleteFunc(numberedBooks(entries), func(b auditedBooking) bool { return b.Date > day })
}

// totals counts the bookings that came in or went out, as the cash report lists them.
func totals(books []auditedBooking) (bookings, income, spent int64) {
	for _, b := range books {
		if !slices.Contains(slipKinds, b.Kind) {
			continue
		}
		bookings++
		for _, effect := range balanceEffect(row{Kind: b.Kind, Data: data{Amount: &b.Amount}}, false) {
			if effect < 0 {
				spent -= effect
			} else {
				income += effect
			}
		}
	}
	return bookings, income, spent
}

// booksState names the entries of a workspace as they are: after a change to any of them, its text
// or a receipt included, it is another one.
func booksState(ctx context.Context, tx pgx.Tx, event string) (state string, err error) {
	err = tx.QueryRow(ctx, `SELECT encode(sha256(convert_to(coalesce(string_agg(id||' '||revision,',' ORDER BY id),''),'UTF8')),'hex')
		FROM entries WHERE event=$1`, event).Scan(&state)
	return state, err
}

// auditChange is a booking that is no longer as the auditors saw it. Was is missing for one that
// was added since, Now for one deleted or moved to another workspace.
type auditChange struct {
	ID       string
	Was, Now *auditedBooking `json:",omitempty"`
	By       string
	At       *time.Time
}

// changedSince compares the books audited up to a day with the whole cashbook as it is now: one
// dated later since is still found, and later bookings are none of the audit's. A number that
// only moved on is no change.
func changedSince(audited, current []auditedBooking, until string) []auditChange {
	now := map[string]*auditedBooking{}
	for i := range current {
		now[current[i].ID] = &current[i]
	}
	changes := []auditChange{}
	for i := range audited {
		was := &audited[i]
		is := now[was.ID]
		delete(now, was.ID)
		if is == nil || is.Revision != was.Revision || !maps.Equal(is.Receipts, was.Receipts) {
			changes = append(changes, auditChange{ID: was.ID, Was: was, Now: is})
		}
	}
	for i := range current {
		if now[current[i].ID] != nil && current[i].Date <= until {
			changes = append(changes, auditChange{ID: current[i].ID, Now: &current[i]})
		}
	}
	return changes
}

// signChanges adds to each change the account and the time of the latest one of the booking or
// of a receipt that is not as it was. One added since goes by itself alone: who attached its
// receipt did not add it.
func signChanges(ctx context.Context, tx pgx.Tx, event string, changes []auditChange) error {
	touched := make([][]string, len(changes))
	var ids []string
	for i, c := range changes {
		touched[i] = []string{c.ID}
		if c.Was != nil && c.Now != nil {
			for _, sides := range [][2]map[string]int64{{c.Was.Receipts, c.Now.Receipts}, {c.Now.Receipts, c.Was.Receipts}} {
				for id, revision := range sides[0] {
					if sides[1][id] != revision {
						touched[i] = append(touched[i], id)
					}
				}
			}
		}
		ids = append(ids, touched[i]...)
	}
	if len(ids) == 0 {
		return nil
	}
	rows, err := tx.Query(ctx, `SELECT DISTINCT ON (o.target) o.target,
			coalesce((SELECT `+accountLabel+` FROM users u WHERE u.name=v.username),v.username),o.recorded_at
		FROM operations o JOIN devices v ON v.id=o.device
		WHERE o.event=$1 AND o.target=ANY($2) AND o.outcome NOT IN ('Konflikt','Geklärt') ORDER BY o.target,o.recorded_at DESC,o.seq DESC`, event, ids)
	if err != nil {
		return err
	}
	type signature struct {
		Target, By string
		At         time.Time
	}
	signed, err := pgx.CollectRows(rows, pgx.RowToStructByPos[signature])
	if err != nil {
		return err
	}
	for i := range changes {
		for _, s := range signed {
			if slices.Contains(touched[i], s.Target) && (changes[i].At == nil || s.At.After(*changes[i].At)) {
				changes[i].By, changes[i].At = s.By, &s.At
			}
		}
	}
	return nil
}

// auditStatement is what the auditors state: it can be corrected after it was recorded.
type auditStatement struct {
	Day, Place, Result, Note string
	Auditors                 []string
	Compared, Asked, Settled int64
}

// auditedTotals are the figures of the books the statement is about.
type auditedTotals struct {
	Until                   string
	Bookings, Income, Spent int64
}

type cashAudit struct {
	ID       string
	Revision int64
	auditStatement
	auditedTotals
	// Opening is what these books began with, where that is on record.
	Opening         *int64
	Fingerprint, By string
	At              time.Time
	// Changes tells for the latest audit what is not as it was.
	Changes []auditChange `json:",omitempty"`
}

type cashAuditRequest struct {
	Event, ID string
	// Revision is that of the audit to correct; 0 records a new one with its Books.
	Revision int64
	auditStatement
	Books *auditedTotals
	// State is that of the books the page showed.
	State string
}

const (
	auditDay   = "Choose a day of the fiscal year that is not in the future."
	auditStale = "This audit has changed. Reload the page."
	auditGone  = "This audit was recorded and has been removed since. Open the form again to record it once more."
)

func (s *auditStatement) check() error {
	names := []string{}
	for _, name := range s.Auditors {
		if name = trimmed(name); name != "" {
			names = append(names, name)
		}
	}
	s.Auditors, s.Place, s.Note = names, trimmed(s.Place), trimmed(s.Note)
	switch {
	case len(names) == 0 || len(names) > 2 || slices.ContainsFunc(names, func(name string) bool { return chars(name) > 120 }):
		return fail("Enter who audited the cash.")
	case !date(s.Day):
		return fail(auditDay)
	case !slices.Contains([]string{"recommended", "remarks", "withheld"}, s.Result):
		return fail("Choose the result of the audit.")
	case s.Result != "recommended" && s.Note == "":
		return fail("Enter the remarks of the auditors.")
	case chars(s.Place) > 200 || chars(s.Note) > 2000 || s.Asked < 0 || s.Asked > 9999 || s.Settled < 0 || s.Settled > s.Asked:
		return fail("Invalid input.")
	}
	return nil
}

// saveCashAudit records an audit with the books as they are, or corrects what one states.
func (a *app) saveCashAudit(ctx context.Context, _ http.ResponseWriter, r *http.Request) (any, error) {
	var q cashAuditRequest
	if err := read(r, &q); err != nil {
		return nil, err
	}
	if !idPattern.MatchString(q.ID) || q.Revision < 0 || (q.Revision == 0) != (q.Books != nil) {
		return nil, fail("Invalid input.")
	}
	if err := q.check(); err != nil {
		return nil, err
	}
	return a.besideBooks(ctx, r, q.Event, func(tx pgx.Tx, d device) error {
		if q.Revision == 0 {
			return q.record(ctx, tx, d)
		}
		return q.correct(ctx, tx, d)
	})
}

// besideBooks changes what is kept beside the bookings of a workspace, for one that is closed too.
func (a *app) besideBooks(ctx context.Context, r *http.Request, event string, change func(pgx.Tx, device) error) (any, error) {
	return a.besideBooksAs(ctx, r, event, keepsBooks, change)
}

// besideBooksAs is besideBooks for the roles that may.
func (a *app) besideBooksAs(ctx context.Context, r *http.Request, event string, may func(role string) bool, change func(pgx.Tx, device) error) (any, error) {
	tx, err := a.db.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	d, err := lockOnlineEvent(ctx, tx, r, event)
	if err != nil {
		return nil, err
	}
	if !may(d.Role) {
		return nil, problem{403, bookkeepOnly}
	}
	if err = change(tx, d); err != nil {
		return nil, err
	}
	return map[string]bool{"saved": true}, tx.Commit(ctx)
}

// recorded tells whether an audit is on record under the ID its page gave it, as after an answer
// that got lost. Only the very same one is taken for it; the page corrects any other. One removed
// meanwhile does not come back.
func (q cashAuditRequest) recorded(ctx context.Context, tx pgx.Tx, event string) (bool, error) {
	var same bool
	err := tx.QueryRow(ctx, `SELECT event=$2 AND revision=1 AND audited_on=$3 AND until=$4 AND auditors=$5 AND place=$6 AND result=$7 AND note=$8
			AND compared=$9 AND asked=$10 AND settled=$11 AND bookings=$12 AND income=$13 AND spent=$14 AND state=$15 FROM cash_audits WHERE id=$1`,
		q.ID, event, q.Day, q.Books.Until, q.Auditors, q.Place, q.Result, q.Note, q.Compared, q.Asked, q.Settled, q.Books.Bookings, q.Books.Income, q.Books.Spent, q.State).Scan(&same)
	if errors.Is(err, pgx.ErrNoRows) {
		var gone bool
		if err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT FROM audit WHERE entity_type='cash_audits' AND subject=$1)", q.ID).Scan(&gone); err == nil && gone {
			err = problem{410, auditGone}
		}
		return false, err
	}
	if err == nil && !same {
		err = problem{409, auditStale}
	}
	return same, err
}

// record keeps an audit together with the books as they are.
func (q cashAuditRequest) record(ctx context.Context, tx pgx.Tx, d device) error {
	if !date(q.Books.Until) {
		return fail(auditDay)
	}
	if there, err := q.recorded(ctx, tx, d.Event); there || err != nil {
		return err
	}
	var general, accounts, within bool
	var year string
	// Where the page is, a day may begin before the server's.
	if err := tx.QueryRow(ctx, `SELECT general_ledger,accounts,coalesce(fiscal_year::text,''),$2::date BETWEEN starts AND ends AND $2::date<=$3::date AND $3::date<=current_date+1
		FROM events WHERE id=$1`, d.Event, q.Books.Until, q.Day).Scan(&general, &accounts, &year, &within); err != nil {
		return err
	}
	if !general {
		return fail("A cash audit is recorded for the general cashbook.")
	}
	if !within {
		return fail(auditDay)
	}
	entries, _, err := workspaceRows(ctx, tx, d, withoutAnyFile)
	if err != nil {
		return err
	}
	state, err := booksState(ctx, tx, d.Event)
	if err != nil {
		return err
	}
	books := booksUntil(entries, q.Books.Until)
	bookings, income, spent := totals(books)
	// What the auditors were shown is what they vouch for. No figure tells of another text or
	// receipt; the state does.
	if q.State != state || bookings != q.Books.Bookings || income != q.Books.Income || spent != q.Books.Spent {
		return problem{409, "The books have changed meanwhile. Check the figures again."}
	}
	if bookings == 0 {
		return fail("There are no bookings up to this day.")
	}
	if q.Compared < 0 || q.Compared > bookings {
		return fail("Check how many bookings were compared with their receipts.")
	}
	opening, err := openingUntil(ctx, tx, d.Event, year, accounts, entries, q.Books.Until)
	if err != nil {
		return err
	}
	raw, err := json.Marshal(books)
	if err != nil {
		return err
	}
	fingerprint := sha256.Sum256([]byte(d.Event + "\n" + q.Books.Until + "\n" + string(raw)))
	if _, err = tx.Exec(ctx, `INSERT INTO cash_audits(id,event,audited_on,until,auditors,place,result,note,compared,asked,settled,
			bookings,income,spent,opening,books,fingerprint,state,recorded_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`,
		q.ID, d.Event, q.Day, q.Books.Until, q.Auditors, q.Place, q.Result, q.Note, q.Compared, q.Asked, q.Settled,
		bookings, income, spent, opening, raw, fingerprint[:], state, d.User); err != nil {
		return err
	}
	return audit(ctx, tx, d.Event, d.User, "Kassenprüfung eingetragen", q.Day)
}

// openingUntil gives what a general cashbook started with as known on a day, as its reports state
// it (reportBalances in app.js): the opening balance entered or, in a cashbook kept as a total, that
// of the accounts its fiscal year documents for it. Nil where none is known or two entered contradict.
func openingUntil(ctx context.Context, tx pgx.Tx, event, year string, accounts bool, entries []row, day string) (*int64, error) {
	standing, within := standingBalances(slices.DeleteFunc(slices.Clone(entries), func(r row) bool { return r.Data.Date > day }), accounts)
	var sum int64
	certain, opened := true, map[string]bool{}
	for _, r := range standing {
		if r.Kind == "opening" && r.Data.Amount != nil {
			account := balanceAccount(r.Data, accounts)
			certain = certain && !opened[account]
			opened[account] = true
			sum += *r.Data.Amount
		}
	}
	for _, r := range within {
		certain = certain && (r.Kind != "opening" || repeatsBook(standing, r, accounts))
	}
	if certain && len(opened) > 0 {
		return &sum, nil
	}
	if !certain || accounts || year == "" {
		return nil, nil
	}
	balances, err := yearAccountBalances(ctx, tx, year)
	if err != nil {
		return nil, err
	}
	balances = slices.DeleteFunc(balances, func(b accountBalance) bool { return !b.Documented || !slices.Contains(b.Workspaces, event) })
	sum = 0
	for _, b := range balances {
		if b.Opening == nil {
			return nil, nil
		}
		sum += *b.Opening
	}
	if len(balances) == 0 {
		return nil, nil
	}
	return &sum, nil
}

// correct changes what the audit states, not the books it is about.
func (q cashAuditRequest) correct(ctx context.Context, tx pgx.Tx, d device) error {
	var revision, bookings int64
	var within bool
	err := tx.QueryRow(ctx, "SELECT revision,bookings,$3::date BETWEEN until AND current_date+1 FROM cash_audits WHERE id=$1 AND event=$2", q.ID, d.Event, q.Day).
		Scan(&revision, &bookings, &within)
	if errors.Is(err, pgx.ErrNoRows) || err == nil && revision != q.Revision {
		return problem{409, auditStale}
	}
	if err != nil {
		return err
	}
	if !within {
		return fail(auditDay)
	}
	if q.Compared < 0 || q.Compared > bookings {
		return fail("Check how many bookings were compared with their receipts.")
	}
	if _, err = tx.Exec(ctx, `UPDATE cash_audits SET revision=revision+1,audited_on=$2,auditors=$3,place=$4,result=$5,note=$6,compared=$7,asked=$8,settled=$9 WHERE id=$1`,
		q.ID, q.Day, q.Auditors, q.Place, q.Result, q.Note, q.Compared, q.Asked, q.Settled); err != nil {
		return err
	}
	return audit(ctx, tx, d.Event, d.User, "Kassenprüfung geändert", q.Day)
}

// removeCashAudit deletes one recorded by mistake; the audit log keeps that there was one.
func (a *app) removeCashAudit(ctx context.Context, _ http.ResponseWriter, r *http.Request) (any, error) {
	var q struct {
		Event, ID string
		Revision  int64
	}
	if err := read(r, &q); err != nil {
		return nil, err
	}
	if !idPattern.MatchString(q.ID) {
		return nil, fail("Invalid input.")
	}
	return a.besideBooks(ctx, r, q.Event, func(tx pgx.Tx, d device) error {
		var day string
		err := tx.QueryRow(ctx, "DELETE FROM cash_audits WHERE id=$1 AND event=$2 AND revision=$3 RETURNING audited_on::text", q.ID, d.Event, q.Revision).Scan(&day)
		if errors.Is(err, pgx.ErrNoRows) {
			// One that is gone already needs no removal.
			var changed bool
			if err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT FROM cash_audits WHERE id=$1)", q.ID).Scan(&changed); err == nil && changed {
				err = problem{409, auditStale}
			}
			return err
		}
		if err != nil {
			return err
		}
		return audit(ctx, tx, d.Event, d.User, "Kassenprüfung entfernt", day)
	})
}

// cashAudits lists a workspace's audits, the latest first and that one with what changed since.
func cashAudits(ctx context.Context, tx pgx.Tx, event string, entries []row) ([]cashAudit, error) {
	rows, err := tx.Query(ctx, `SELECT c.id::text,c.revision,c.audited_on::text,c.until::text,c.auditors,c.place,c.result,c.note,c.compared,c.asked,c.settled,
			c.bookings,c.income,c.spent,c.opening,c.fingerprint,`+accountLabel+`,c.recorded_at,
			CASE WHEN row_number() OVER (ORDER BY c.audited_on DESC,c.recorded_at DESC)=1 THEN c.books END
		FROM cash_audits c JOIN users u ON u.name=c.recorded_by WHERE c.event=$1 ORDER BY c.audited_on DESC,c.recorded_at DESC`, event)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := []cashAudit{}
	var audited []auditedBooking
	for rows.Next() {
		var c cashAudit
		var fingerprint, books []byte
		if err = rows.Scan(&c.ID, &c.Revision, &c.Day, &c.Until, &c.Auditors, &c.Place, &c.Result, &c.Note, &c.Compared, &c.Asked, &c.Settled,
			&c.Bookings, &c.Income, &c.Spent, &c.Opening, &fingerprint, &c.By, &c.At, &books); err != nil {
			return nil, err
		}
		c.Fingerprint = hex.EncodeToString(fingerprint)
		if books != nil {
			if err = json.Unmarshal(books, &audited); err != nil {
				return nil, err
			}
		}
		list = append(list, c)
	}
	if err = rows.Err(); err != nil || len(list) == 0 {
		return list, err
	}
	list[0].Changes = changedSince(audited, numberedBooks(entries), list[0].Until)
	return list, signChanges(ctx, tx, event, list[0].Changes)
}
