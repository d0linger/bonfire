package main

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
)

func TestBookCheckTurnIsTenPastFourInVienna(t *testing.T) {
	for _, tc := range []struct{ name, now, want string }{
		{"in the day", "2026-12-31T11:00:00Z", "2026-12-31T03:10:00Z"},
		{"a second before", "2027-01-01T03:09:59Z", "2026-12-31T03:10:00Z"},
		{"on time", "2027-01-01T03:10:00Z", "2027-01-01T03:10:00Z"},
		{"the clocks went forward", "2027-03-28T02:10:00Z", "2027-03-28T02:10:00Z"},
		{"the clocks went back", "2027-10-31T03:10:00Z", "2027-10-31T03:10:00Z"},
	} {
		now, err := time.Parse(time.RFC3339, tc.now)
		if err != nil {
			t.Fatal(err)
		}
		if got := bookCheckTurn(now).UTC().Format(time.RFC3339); got != tc.want {
			t.Errorf("%s: %s, want %s", tc.name, got, tc.want)
		}
	}
}

func TestFiguresAreComparedWithTheNote(t *testing.T) {
	book := func(id string, balance *int64) checkedBook {
		return checkedBook{ID: id, Name: "Synthetic " + id, Figures: bookSums{"balance": balance, "income": amount(500)}}
	}
	note := calculatedBooks{Rules: map[string]int{"balance": 1, "income": 1}, Books: []checkedBook{book("a", amount(100)), book("b", nil)}}
	for _, tc := range []struct {
		name  string
		now   calculatedBooks
		found []string
		rules []string
	}{
		{"nothing changed", calculatedBooks{note.Rules, note.Books}, nil, nil},
		{"one figure", calculatedBooks{note.Rules, []checkedBook{book("a", amount(90)), book("b", nil)}}, []string{"a|balance|before|100|90"}, nil},
		{"one that is there now", calculatedBooks{note.Rules, []checkedBook{book("a", amount(100)), book("b", amount(0))}}, []string{"b|balance|before||0"}, nil},
		{"another rule", calculatedBooks{map[string]int{"balance": 2, "income": 1}, []checkedBook{book("a", amount(90)), book("b", nil)}}, nil, []string{"balance"}},
		{"a figure that is new", calculatedBooks{map[string]int{"balance": 1, "income": 1, "counted": 1}, note.Books}, nil, nil},
		{"one that is gone", calculatedBooks{map[string]int{"balance": 1}, note.Books}, nil, nil},
		{"another workspace", calculatedBooks{note.Rules, []checkedBook{book("a", amount(100)), book("c", nil)}}, []string{"c|added|before||", "b|missing|before||"}, nil},
	} {
		differences, changed := sinceNote(note, tc.now)
		var found []string
		for _, d := range differences {
			found = append(found, d.key())
		}
		if !slices.Equal(found, tc.found) || !slices.Equal(changed, tc.rules) {
			t.Errorf("%s: %v %v, want %v %v", tc.name, found, changed, tc.found, tc.rules)
		}
	}
}

func TestBooksAreCheckedInThemselves(t *testing.T) {
	sums := func(balance int64) bookSums {
		return bookSums{"bookings": amount(3), "opening": amount(0), "income": amount(500), "expenses": amount(400), "balance": &balance, "counted": nil}
	}
	for _, tc := range []struct {
		name string
		book checkedBook
		want []string
	}{
		{"an open one", checkedBook{ID: "a", Figures: sums(100), twice: 100}, nil},
		{"added up in another way", checkedBook{ID: "a", Figures: sums(100), twice: 90}, []string{"a|balance|again||10"}},
		{"as approved", checkedBook{ID: "a", Figures: sums(100), approved: sums(100), twice: 100}, nil},
		{"other than approved", checkedBook{ID: "a", Figures: sums(100), approved: sums(80), twice: 100}, []string{"a|balance|closing|80|100"}},
		{"a period, whose entries make no balance", checkedBook{ID: "a", period: true, Figures: sums(100), approved: sums(80), twice: 7}, nil},
	} {
		var found []string
		for _, d := range inThemselves(calculatedBooks{Books: []checkedBook{tc.book}}) {
			found = append(found, d.key())
		}
		if !slices.Equal(found, tc.want) {
			t.Errorf("%s: %v, want %v", tc.name, found, tc.want)
		}
	}
}

// checkedBooks is a cashbook with a closed event, both invented, and how far the
// clock the checks go by is ahead of the real one, which dates the entries.
type checkedBooks struct {
	*transactionFixture
	year, ledger, fair, entry string
	ahead                     time.Duration
}

// clock runs on with the real one, however long or short a test takes.
func (b *checkedBooks) clock() time.Time { return time.Now().Add(b.ahead) }

func newCheckedBooks(t *testing.T, year string) *checkedBooks {
	f := newTxFixture(t)
	a, day := f.app, year+"-05-02"
	// All tests share a database: the others start without a check, as this one does.
	forget := func() {
		if _, err := f.owner.Exec(context.Background(), "DELETE FROM book_checks; DELETE FROM book_figures"); err != nil {
			t.Fatal(err)
		}
	}
	forget()
	t.Cleanup(forget)
	b := &checkedBooks{transactionFixture: f}
	b.year = f.atomic(a.years, "/api/years", fiscalYear{Name: "Synthetic " + year, Starts: year + "-01-01", Ends: year + "-12-31"}).(fiscalYear).ID
	b.ledger = f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", b.year)
	b.fair = f.atomic(a.events, "/api/events", event{Name: "Synthetic fair", Year: b.year, Starts: day, Ends: day}).(event).ID
	entry := func(kind string, cents int64) op {
		return op{ID: uuid(), Target: uuid(), Kind: kind, Data: data{Label: "Synthetic " + kind, Date: day, Amount: amount(cents), Method: "Bar"}}
	}
	sold := entry("income", 30000)
	b.entry = sold.Target
	f.mustBook(b.fair, entry("opening", 5000), sold, entry("expense", 4000), entry("actual", 31000))
	if _, err := f.request(t.Context(), a.syncEvent, "/api/online?event="+b.fair, request{Action: "Abschluss"}); err != nil {
		t.Fatal(err)
	}
	f.mustBook(b.ledger, entry("opening", 100000), entry("income", 2500), entry("expense", 1200))
	return b
}

// start is the app starting as another release, without an entry since.
func (b *checkedBooks) start(program string) *bookCheck {
	b.t.Helper()
	b.app.books.program = program
	b.app.books.written.Store(0)
	return b.turn(time.Second)
}

// turn does what is due after a while, and gives the last check.
func (b *checkedBooks) turn(later time.Duration) *bookCheck {
	b.t.Helper()
	b.ahead += later
	if err := b.app.watchBooks(b.t.Context(), b.clock()); err != nil {
		b.t.Fatal(err)
	}
	last, _, err := lastBookChecks(b.t.Context(), b.owner)
	if err != nil {
		b.t.Fatal(err)
	}
	return last
}

// night is the check of the next night, however many hours the day until then has.
func (b *checkedBooks) night() *bookCheck {
	b.t.Helper()
	now := b.clock()
	next := now
	for !bookCheckTurn(next).After(now) {
		next = next.Add(time.Hour)
	}
	return b.turn(bookCheckTurn(next).Sub(now))
}

// quietly changes the fair's income as a faulty upgrade or a damaged disk would:
// nothing in the audit log tells of it.
func (b *checkedBooks) quietly(cents int64) {
	b.t.Helper()
	b.untold("UPDATE entries SET data=jsonb_set(data,'{Amount}',to_jsonb($2::bigint)) WHERE id=$1 AND event=$3", b.entry, cents, b.fair)
}

// untold changes the database without a line in the audit log.
func (b *checkedBooks) untold(change string, args ...any) {
	b.t.Helper()
	tx, err := b.owner.Begin(b.t.Context())
	if err != nil {
		b.t.Fatal(err)
	}
	defer tx.Rollback(context.Background())
	if _, err = tx.Exec(b.t.Context(), "SET LOCAL session_replication_role='replica'"); err == nil {
		_, err = tx.Exec(b.t.Context(), change, args...)
	}
	if err == nil {
		err = tx.Commit(b.t.Context())
	}
	if err != nil {
		b.t.Fatal(err)
	}
}

// of are the differences of one workspace, without its name.
func (b *checkedBooks) of(check *bookCheck, workspace string) (found []string) {
	for _, d := range check.Differences {
		if d.ID == workspace {
			found = append(found, strings.TrimPrefix(d.key(), workspace+"|"))
		}
	}
	return found
}

func (b *checkedBooks) held() bool {
	b.t.Helper()
	return b.value("SELECT (books_held() IS NOT NULL)::text") == "true"
}

func booking(day string) op {
	return op{ID: uuid(), Target: uuid(), Kind: "expense", Data: data{Label: "Synthetic hose", Date: day, Amount: amount(8750), Method: "Bar"}}
}

func TestBooksAreCheckedAfterAnUpdateAndEveryNight(t *testing.T) {
	// The night has its turn before the first minutes of this test, or after them.
	if wait := time.Until(bookCheckTurn(time.Now().Add(2 * time.Minute))); wait > 0 {
		time.Sleep(wait)
	}
	b := newCheckedBooks(t, "2361")
	a, day := b.app, "2361-06-01"

	// The first start has nothing to compare with. It checks each book for itself.
	first := b.start("one")
	if first == nil || first.Kind != "update" || first.Comparison != "first" || first.Holds || len(b.of(first, b.ledger))+len(b.of(first, b.fair)) > 0 {
		t.Fatalf("the first check: %+v", first)
	}
	if again := b.turn(time.Minute); again.ID != first.ID {
		t.Fatalf("a second check in the same hour: %+v", again)
	}
	noted := b.value("SELECT at::text FROM book_figures")
	figures := func(id string) string {
		t.Helper()
		return b.value(`SELECT concat_ws(' ',f->>'bookings',f->>'opening',f->>'income',f->>'expenses',f->>'balance',f->>'counted',f->>'result')
			FROM book_figures,jsonb_array_elements(figures->'Books') b,LATERAL (SELECT b->'Figures' AS f) x WHERE b->>'ID'=$1`, id)
	}
	if got := figures(b.fair); got != "2 5000 30000 4000 31000 31000 26000" {
		t.Fatalf("the closed fair adds up to %s", got)
	}
	if got := figures(b.ledger); got != "2 100000 2500 1200 101300" {
		t.Fatalf("the cashbook adds up to %s", got)
	}

	// What is booked goes into the note once nobody entered anything for a minute.
	b.mustBook(b.ledger, booking(day))
	b.ahead = time.Second
	if b.turn(0); b.value("SELECT at::text FROM book_figures") != noted {
		t.Fatal("the figures were noted while someone still books")
	}
	if b.turn(2 * time.Minute); figures(b.ledger) != "3 100000 2500 9950 92550" {
		t.Fatalf("the cashbook adds up to %s", figures(b.ledger))
	}

	// An update that changes nothing.
	same := b.start("two")
	if same.Kind != "update" || same.Outcome != first.Outcome || same.Comparison != "compared" || same.Holds || !same.Figures.Updated ||
		same.Figures.Since == nil || len(same.Figures.Before) != len(same.Figures.Now) {
		t.Fatalf("an update that changes nothing: %+v", same)
	}
	// Someone who books right before the update leaves nothing to compare with.
	b.mustBook(b.ledger, booking(day))
	if got := b.start("three"); got.Comparison != "entered" || got.Holds || len(b.of(got, b.ledger)) > 0 {
		t.Fatalf("an update right after a booking: %+v", got)
	}
	if got := b.night(); got.Kind != "night" || got.Comparison != "compared" || got.Holds || got.Figures.Now != nil && got.Outcome == "same" {
		t.Fatalf("the check of the night: %+v", got)
	}

	// An update that changes an amount in the closed event.
	b.quietly(29000)
	found := b.start("four")
	want := []string{"balance|before|31000|30000", "income|before|30000|29000", "result|before|26000|25000",
		"income|closing|30000|29000", "balance|closing|31000|30000"}
	if got := b.of(found, b.fair); !slices.Equal(got, want) {
		t.Fatalf("an update that changes an amount: %v, want %v", got, want)
	}
	if !found.Holds || found.Kind != "update" || !b.held() {
		t.Fatalf("the books are not held: %+v", found)
	}

	// The books can be read, signing in goes on, and nothing can be booked.
	refused, asked := httptest.NewRecorder(), httptest.NewRequest(http.MethodPost, "/", nil)
	asked.Header.Set("Accept", "application/json")
	route(func(context.Context, http.ResponseWriter, *http.Request) (any, error) {
		return nil, b.book(b.ledger, booking(day))
	})(refused, asked)
	if body := refused.Body.String(); refused.Code != http.StatusLocked || !strings.Contains(body, "can only be read at the moment") {
		t.Fatalf("a booking while the books are held: %d %s", refused.Code, body)
	}
	for _, sql := range []string{"UPDATE users SET last_login_at=now() WHERE name='leitung'", "INSERT INTO audit(username,action,subject) VALUES('leitung','Synthetic','while held')"} {
		if _, err := a.db.Exec(t.Context(), sql); err != nil {
			t.Fatalf("%s: %v", sql, err)
		}
	}
	for role, told := range map[string]bool{roleAdmin: true, roleWrite: true, roleRead: false} {
		open, err := a.openBooks(t.Context(), role)
		if err != nil || open == nil || !open.Holds || !open.Updated || (len(open.Differences) > 0) != told {
			t.Fatalf("what a %s account learns: %+v %v", role, open, err)
		}
	}
	// The monitoring and the worker's alert address learn of it.
	told := func(held bool) {
		t.Helper()
		worker := &backupWorker{service: t.Context(), db: b.owner.Config().ConnConfig}
		worker.ready.Store(true)
		worker.readHistory(b.clock())
		value := map[bool]string{false: "0", true: "1"}[held]
		if !worker.historyRead || worker.booksHeld != held || b.metric("bonfire_books_held") != value {
			t.Fatalf("told: %v %v %s, want %v", worker.historyRead, worker.booksHeld, b.metric("bonfire_books_held"), held)
		}
		if at := b.metric("bonfire_books_checked_timestamp_seconds"); at != b.value("SELECT extract(epoch FROM max(at))::bigint::text FROM book_checks") {
			t.Fatalf("the last check is given as %s", at)
		}
	}
	told(true)
	// The nights after find it again, and the note stays as it was before.
	if got := b.night(); got.Kind != "night" || !got.Holds || !slices.Equal(b.of(got, b.fair), want) {
		t.Fatalf("the night after: %v %+v", b.of(got, b.fair), got)
	}

	// A release that puts it right lets go of the books by itself, whichever account was edited meanwhile.
	b.value("INSERT INTO users(name,password,role) VALUES('synthetic-held-2361','unused','Read') RETURNING name")
	b.quietly(30000)
	if got := b.start("five"); got.Holds || len(b.of(got, b.fair)) > 0 || got.Comparison != "compared" || b.held() {
		t.Fatalf("the corrected release: %+v", got)
	}
	told(false)
	b.mustBook(b.ledger, booking(day))

	// Held right after a booking, nothing is calculated for a note that has to stay as it is.
	b.quietly(29000)
	if got := b.start("six"); got.Comparison != "entered" || !b.held() {
		t.Fatalf("a difference right after a booking: %+v", got)
	}
	tx, err := a.db.Begin(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(context.Background())
	if kind, note, err := a.bookCheckDue(t.Context(), tx, b.clock()); kind != "" || note || err != nil {
		t.Fatalf("due while the books are held: %q %t %v", kind, note, err)
	}
}

func TestDifferenceIsAcceptedByAnAdministrator(t *testing.T) {
	b := newCheckedBooks(t, "2362")
	a, day := b.app, "2362-06-01"
	b.start("one")
	b.quietly(28000)
	found := b.night()
	if !found.Holds || len(b.of(found, b.fair)) != 5 {
		t.Fatalf("what changed without an entry: %+v", found)
	}
	const path = "/api/book-checks/decide"
	password := os.Getenv("BONFIRE_ADMIN_PASSWORD")
	b.refused(422, "Say why", a.decideBookCheck, path, bookDecision{ID: found.ID, Reason: "  ", CurrentPassword: password})
	b.refused(403, "Check your current password.", a.decideBookCheck, path, bookDecision{ID: found.ID, Reason: "Synthetic", CurrentPassword: "another"})
	b.refused(409, "Another check", a.decideBookCheck, path, bookDecision{ID: found.ID - 1, Reason: "Synthetic", CurrentPassword: password})
	if !b.held() {
		t.Fatal("a refused decision opened the books")
	}
	decision := bookDecision{ID: found.ID, Reason: "The stand paid back two coupons", CurrentPassword: password}
	b.atomic(a.decideBookCheck, path, decision)
	b.refused(409, "Another check", a.decideBookCheck, path, decision)
	if b.held() {
		t.Fatal("the books are still held")
	}
	if got := b.value("SELECT count(*)::text FROM audit WHERE action LIKE 'Abweichende Summen angenommen%' AND subject=$1 AND username='leitung'", strconv.FormatInt(found.ID, 10)); got != "1" {
		t.Fatalf("the decision has %s lines in the audit log", got)
	}
	if got := b.value(`SELECT e.explanation FROM audit a JOIN decision_evidence e ON e.audit_id=a.id WHERE a.action LIKE 'Abweichende Summen angenommen%' ORDER BY a.id DESC LIMIT 1`); got != decision.Reason {
		t.Fatalf("the reason: %q", got)
	}
	b.mustBook(b.ledger, booking(day))
	// The closing still says something else: that is decided on, and stays quiet.
	b.turn(2 * time.Minute)
	if got := b.night(); got.Holds || len(b.of(got, b.fair)) > 0 {
		t.Fatalf("the night after the decision: %+v", got)
	}
	// Another change of the same entry is a new difference.
	b.quietly(27000)
	if got := b.night(); !got.Holds || !slices.Contains(b.of(got, b.fair), "income|closing|30000|27000") {
		t.Fatalf("another change: %+v", got)
	}
}

// What was different before anybody looked is shown without keeping people from
// working, that night and later. What comes on top of it is not.
func TestFirstCheckHoldsNothing(t *testing.T) {
	b := newCheckedBooks(t, "2363")
	b.quietly(29000)
	if first := b.start("one"); first.Outcome != "different" || first.Holds || len(b.of(first, b.fair)) != 2 {
		t.Fatalf("the first check: %+v", first)
	}
	if open, err := b.app.openBooks(t.Context(), roleRead); err != nil || open != nil {
		t.Fatalf("a reading account is told of it: %+v %v", open, err)
	}
	if open, err := b.app.openBooks(t.Context(), roleWrite); err != nil || open == nil || open.Holds || len(open.Differences) < 2 {
		t.Fatalf("a bookkeeper is not told of it: %+v %v", open, err)
	}
	for range 2 {
		if got := b.night(); got.Outcome != "different" || got.Holds {
			t.Fatalf("the night after: %+v", got)
		}
	}
	b.quietly(28000)
	if got := b.night(); !got.Holds {
		t.Fatalf("another change: %+v", got)
	}
	b.quietly(29000)
	if got := b.night(); got.Outcome != "different" || got.Holds || b.held() {
		t.Fatalf("without the other change: %+v", got)
	}
}

// An approved period adds up to what was approved: what is dated there now, in the
// workspaces of its year.
func TestApprovedPeriodIsCheckedByItsDates(t *testing.T) {
	b := newCheckedBooks(t, "2365")
	period := balanceEntry("period", "2365-01-01", 0)
	period.Data.To = "2365-05-31"
	b.mustBook(b.ledger, balanceEntry("actual", period.Data.To, 101300), period)
	b.event = b.ledger
	approved, err := b.request(t.Context(), b.app.manage, "/api/manage", map[string]string{"Action": "period-close", "Target": period.Target})
	if err != nil {
		t.Fatal(err)
	}
	other := b.atomic(b.app.years, "/api/years", fiscalYear{Name: "Synthetic 2366", Starts: "2366-01-01", Ends: "2366-12-31"}).(fiscalYear).ID
	namesake := balanceEntry("income", "2366-05-02", 30000)
	namesake.Target = b.entry
	b.mustBook(b.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", other), namesake)
	later := balanceEntry("income", "2365-06-10", 700)
	b.mustBook(b.ledger, later)
	if first := b.start("one"); len(b.of(first, approved.(string))) > 0 {
		t.Fatalf("an approved period as it was approved: %v", b.of(first, approved.(string)))
	}
	// Another date alone leaves the sums of the workspace as they are, not those of the period.
	redate := func(event, entry, date string) {
		t.Helper()
		b.untold("UPDATE entries SET data=jsonb_set(data,'{Date}',to_jsonb($3::text)) WHERE event=$1 AND id=$2", event, entry, date)
	}
	redate(b.ledger, later.Target, "2365-05-10")
	moved := b.night()
	if got := b.of(moved, approved.(string)); !moved.Holds || !slices.Equal(got, []string{"bookings|closing|4|5", "income|closing|32500|33200"}) || len(b.of(moved, b.ledger)) > 0 {
		t.Fatalf("a booking moved into an approved period: %v %v", got, b.of(moved, b.ledger))
	}
	redate(b.ledger, later.Target, later.Data.Date)
	redate(b.fair, b.entry, "2365-06-01")
	if got := b.of(b.night(), approved.(string)); !slices.Equal(got, []string{"bookings|closing|4|3", "income|closing|32500|2500"}) {
		t.Fatalf("a booking moved out of an approved period: %v", got)
	}
	redate(b.fair, b.entry, "2365-05-02")
	b.quietly(29000)
	if got := b.of(b.night(), approved.(string)); !slices.Equal(got, []string{"income|closing|32500|31500"}) {
		t.Fatalf("an approved period with another amount: %v", got)
	}
}

// An upgrade that writes entries tells the audit log of it. Nobody entered that:
// the figures are compared all the same.
func TestUpgradeIsNotTakenForAnEntry(t *testing.T) {
	b := newCheckedBooks(t, "2364")
	b.start("one")
	// upgrade says whether the note went on from behind what the upgrade wrote. others
	// is what somebody else does while it runs.
	upgrade := func(others func(), change string, args ...any) bool {
		t.Helper()
		mark := b.value("SELECT chains::text FROM book_figures")
		tx, err := b.owner.Begin(t.Context())
		if err != nil {
			t.Fatal(err)
		}
		defer tx.Rollback(context.Background())
		if _, err = tx.Exec(t.Context(), change, args...); err != nil {
			t.Fatal(err)
		}
		if others != nil {
			others()
		}
		moveBookMark(t.Context(), tx)
		if err = tx.Commit(t.Context()); err != nil {
			t.Fatal(err)
		}
		return b.value("SELECT chains::text FROM book_figures") != mark
	}
	if !upgrade(nil, "UPDATE entries SET data=data||'{\"Label\":\"Synthetic, upgraded\"}' WHERE id=$1", b.entry) {
		t.Fatal("something was entered since the note")
	}
	if got := b.start("two"); got.Comparison != "compared" || got.Holds {
		t.Fatalf("an upgrade that keeps the sums: %+v", got)
	}
	// Someone books before the next one: the note does not hold any more, and stays where it is.
	b.mustBook(b.ledger, booking("2364-06-01"))
	if upgrade(nil, "UPDATE entries SET data=data||'{\"Label\":\"Synthetic, upgraded again\"}' WHERE id=$1", b.entry) {
		t.Fatal("the booking was overlooked")
	}
	if got := b.start("three"); got.Comparison != "entered" || got.Holds {
		t.Fatalf("an upgrade after a booking: %+v", got)
	}
	// So it does where the last release still takes a booking while the upgrade runs.
	b.turn(2 * time.Minute)
	if upgrade(func() { b.mustBook(b.ledger, booking("2364-06-02")) }, "UPDATE entries SET data=data||'{\"Label\":\"Synthetic, upgraded meanwhile\"}' WHERE id=$1", b.entry) {
		t.Fatal("the booking made meanwhile was overlooked")
	}
	if got := b.start("three and a half"); got.Comparison != "entered" || got.Holds {
		t.Fatalf("an upgrade during a booking: %+v", got)
	}
	b.turn(2 * time.Minute)
	if !upgrade(nil, "UPDATE entries SET data=jsonb_set(data,'{Amount}','31000') WHERE id=$1", b.entry) {
		t.Fatal("something was entered since the note")
	}
	if got := b.start("four"); got.Comparison != "compared" || !got.Holds || !slices.Contains(b.of(got, b.fair), "income|before|30000|31000") {
		t.Fatalf("an upgrade that changes a sum: %+v", got)
	}
	b.intact("after upgrades that moved the mark")
}

// Every table the app may write to is held with the books, or named here with the
// reason why it is not.
func TestHeldBooksCoverEveryTable(t *testing.T) {
	f := newTxFixture(t)
	goesOn := map[string]string{
		"audit": "the log goes on", "audit_checks": "the log goes on",
		"book_checks": "the checks themselves", "book_figures": "the checks themselves",
		"devices": "each account that reads gets one", "grants_event": "who may open what", "users": "accounts",
		"sessions": "signing in", "login_attempt_windows": "signing in", "login_challenges": "signing in", "otp_failures": "signing in",
		"password_changes": "signing in", "mfa_enrollments": "signing in", "recovery_codes": "signing in",
		"passkeys": "signing in", "passkey_challenges": "signing in", "session_policy": "signing in", "sign_ins": "signing in",
		"news_seen": "what an account has read", "print_log": "reading and printing go on", "receipt_requests": "a link can end at any time",
		"booking_questions": "a message changes nothing in the books", "own_tasks": "a note of what is to be done",
		"sign_in_pictures": "looks", "sign_in_picture_files": "looks",
	}
	// Of the bits of tgtype, 28 stand for inserting, deleting and updating.
	rows, err := f.owner.Query(t.Context(), `SELECT c.relname,EXISTS(SELECT FROM pg_trigger t WHERE t.tgrelid=c.oid AND t.tgname='hold_books' AND t.tgenabled='O' AND t.tgtype&28=28)
		FROM pg_class c WHERE c.relkind='r' AND c.relnamespace='public'::regnamespace
		AND (has_table_privilege('bonfire_runtime',c.oid,'INSERT,UPDATE,DELETE') OR has_any_column_privilege('bonfire_runtime',c.oid,'INSERT,UPDATE')) ORDER BY 1`)
	if err != nil {
		t.Fatal(err)
	}
	var name string
	var held bool
	if _, err = pgx.ForEachRow(rows, []any{&name, &held}, func() error {
		if _, listed := goesOn[name]; listed == held {
			t.Errorf("%s: held %t, listed %t", name, held, listed)
		}
		delete(goesOn, name)
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	for name := range goesOn {
		t.Errorf("%s is listed, but the app does not write to it", name)
	}
}
