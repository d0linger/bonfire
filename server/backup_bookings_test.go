package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
)

// A schedule that follows the bookings starts a quarter of an hour after the last
// one, two hours after the first one at the latest, and once a week without any.
func TestBackupFollowsTheBookings(t *testing.T) {
	day := time.Date(2026, 3, 4, 0, 0, 0, 0, time.Local) // a Wednesday
	at := func(hour, minute int) time.Time {
		return day.Add(time.Duration(hour)*time.Hour + time.Duration(minute)*time.Minute)
	}
	sunday := time.Date(2026, 3, 8, 3, 0, 0, 0, time.Local)
	ran := at(12, 0)
	b := &backupWorker{state: backupState{Last: map[string]backupHealth{},
		Schedules: map[string]backupSchedule{"local": {Cron: weeklyRun, Since: day.AddDate(0, 0, -7), Bookings: true}}}}
	for _, tc := range []struct {
		label string
		h     backupHealth
		new   *enteredBooks
		next  time.Time
	}{
		{"nothing new", backupHealth{}, nil, sunday},
		{"one booking", backupHealth{}, &enteredBooks{at(20, 0), at(20, 0)}, at(20, 15)},
		{"bookings go on", backupHealth{}, &enteredBooks{at(20, 0), at(21, 40)}, at(21, 55)},
		{"bookings go on for long", backupHealth{}, &enteredBooks{at(20, 0), at(21, 55)}, at(22, 0)},
		{"after the week's run", backupHealth{}, &enteredBooks{sunday, sunday}, sunday},
		// The repeat of a failed backup holds what came since as well.
		{"a repeat waits", backupHealth{Tries: 1, RetryAt: new(at(20, 45))}, &enteredBooks{at(20, 0), at(20, 0)}, at(20, 45)},
		{"a run by hand failed", backupHealth{Outcome: "failed"}, &enteredBooks{at(11, 0), at(11, 0)}, at(11, 15)},
		// A failure that lasts is tried again a day later, not with each booking.
		{"every repeat failed", backupHealth{Outcome: "failed", Tries: len(backupRetryWaits) + 1}, &enteredBooks{at(11, 0), at(20, 0)}, ran.Add(24 * time.Hour)},
	} {
		tc.h.LastAttempt, tc.h.LastSuccess = &ran, &ran
		b.state.Last["local"], b.entered = tc.h, map[string]*enteredBooks{"local": tc.new}
		if h := b.health("local", ran); h.Next == nil || !h.Next.Equal(tc.next) {
			t.Errorf("%s: next %v, want %v", tc.label, h.Next, tc.next)
		}
		if b.health("local", tc.next.Add(-time.Second)).Due || !b.health("local", tc.next).Due {
			t.Errorf("%s: not due exactly at %v", tc.label, tc.next)
		}
	}
	// What waits for its backup longer than that is late, on the page and in the metric.
	b.state.Last["local"], b.entered["local"] = backupHealth{LastAttempt: &ran, LastSuccess: &ran}, &enteredBooks{at(20, 0), at(20, 0)}
	if late := b.health("local", at(21, 15)).Overdue; late != 3600 {
		t.Errorf("overdue for %d seconds, want an hour", late)
	}
	w, asked := httptest.NewRecorder(), backupNow().Unix()
	b.scheduleMetrics(w, httptest.NewRequest("GET", "/metrics", nil))
	_, late, _ := strings.Cut(w.Body.String(), `bonfire_backup_overdue_seconds{target="local"} `)
	if since, err := strconv.ParseInt(strings.TrimSpace(late), 10, 64); err != nil || since < asked-at(20, 15).Unix() || since > backupNow().Unix()-at(20, 15).Unix() {
		t.Errorf("the metric does not know what waits: %s", w.Body.String())
	}
	// Hours later, the alert address hears that it did not start; not while a
	// repeat waits, nor in the day after all of them failed.
	if b.didNotStart("local", at(20, 15).Add(lateAfter)) || !b.didNotStart("local", at(20, 16).Add(lateAfter)) {
		t.Error("a backup after bookings that does not start is not told after six hours")
	}
	for label, h := range map[string]backupHealth{
		"a repeat waits":      {LastAttempt: &ran, Tries: 3, RetryAt: new(at(29, 0))},
		"every repeat failed": {LastAttempt: new(at(20, 30)), Tries: len(backupRetryWaits) + 1},
	} {
		b.state.Last["local"] = h
		if b.didNotStart("local", at(28, 0)) {
			t.Errorf("%s: told as not started", label)
		}
	}
	// Changed since, a schedule does not wait for the failures of the one before.
	b.state.Last["local"] = backupHealth{LastAttempt: &ran, Tries: len(backupRetryWaits) + 1, Outcome: "failed"}
	b.state.Schedules["local"] = backupSchedule{Cron: weeklyRun, Since: at(13, 0), Bookings: true}
	if h := b.health("local", at(20, 0)); !h.Next.Equal(at(20, 15)) {
		t.Errorf("a new schedule waits until %v", h.Next)
	}
	// Switched off, what is new no longer matters.
	b.state.Last["local"] = backupHealth{LastAttempt: &ran, LastSuccess: &ran}
	b.state.Schedules["local"] = backupSchedule{Cron: weeklyRun, Since: day.AddDate(0, 0, -7)}
	if h := b.health("local", at(23, 0)); h.Due || !h.Next.Equal(sunday) || h.Overdue != 0 {
		t.Errorf("a plain schedule follows the bookings: %+v", h)
	}
}

// The choice is stored so that an earlier release, which does not know it, backs up
// once a week and removes nothing, and each part of it is in the audit receipt.
func TestScheduleAfterBookingsIsStored(t *testing.T) {
	unreachable, err := pgx.ParseConfig("postgres://nobody@127.0.0.1:1/none?sslmode=disable&connect_timeout=1")
	if err != nil {
		t.Fatal(err)
	}
	since, again := backupNow().AddDate(0, 0, -3), backupNow().Add(time.Hour)
	b := &backupWorker{db: unreachable, storageDir: t.TempDir(), state: backupState{
		Schedules: map[string]backupSchedule{"local": {Cron: "0 2 * * *", Days: 30, Since: since}},
		Last:      map[string]backupHealth{"local": {Tries: 2, RetryAt: &again}}}}
	send := func(q backupCommand) {
		t.Helper()
		raw, err := json.Marshal(q)
		if err != nil {
			t.Fatal(err)
		}
		// Its receipt waits for the database.
		b.state.PendingSchedule = nil
		out := httptest.NewRecorder()
		b.command(out, httptest.NewRequest("POST", "/", bytes.NewReader(raw)))
		if out.Code != http.StatusServiceUnavailable || b.state.PendingSchedule == nil {
			t.Fatalf("%+v: %d %s", q, out.Code, out.Body)
		}
	}
	send(backupCommand{Action: "schedule", Target: "local", Days: 14, Bookings: true, Steps: true})
	var earlier struct {
		Schedules map[string]struct {
			Cron string
			Days int
		}
	}
	raw, err := os.ReadFile(filepath.Join(b.storageDir, "state.json"))
	if err != nil || json.Unmarshal(raw, &earlier) != nil || earlier.Schedules["local"].Cron != weeklyRun || earlier.Schedules["local"].Days != 0 {
		t.Fatalf("what an earlier release finds: %+v, %v", earlier.Schedules, err)
	}
	s := b.state.Schedules["local"]
	if !s.Bookings || !s.Steps || !s.Since.After(since) || b.state.Last["local"].RetryAt != nil {
		t.Fatalf("stored: %+v, %+v", s, b.state.Last["local"])
	}
	if changes := b.state.PendingSchedule.Changes; len(changes) != 4 || changes["after_bookings"]["new_value"] != true || changes["kept_in_steps"]["new_value"] != true {
		t.Fatalf("recorded: %v", changes)
	}
	if receipt := b.effectiveReceipts("service/operator")[0].Changes; receipt["after_bookings"]["new_value"] != true || receipt["kept_in_steps"]["new_value"] != true {
		t.Fatalf("recorded after a restore: %v", receipt)
	}
	// Another retention alone leaves what is planned.
	planned := s.Since
	send(backupCommand{Action: "schedule", Target: "local", Days: 90, Bookings: true})
	if s := b.state.Schedules["local"]; !s.Bookings || s.Steps || s.Days != 90 || !s.Since.Equal(planned) || len(b.state.PendingSchedule.Changes) != 2 {
		t.Fatalf("after another retention: %+v, %v", s, b.state.PendingSchedule.Changes)
	}
}

// Kept in steps are the archives of the last day and the last one of each of 14
// days, 13 months and 8 years.
func TestArchivesKeptInSteps(t *testing.T) {
	steps := backupSchedule{Steps: true}
	archive := func(at time.Time) backupFile {
		return backupFile{Name: "bonfire-" + at.UTC().Format(archiveTime) + "-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.dump.enc", At: at}
	}
	days := func(files []backupFile) (out []string) {
		for _, f := range files {
			out = append(out, f.made().In(time.Local).Format("2006-01-02 15h"))
		}
		slices.Sort(out)
		return out
	}
	// One each evening over nine years, as the clean-up after each of them leaves them.
	var kept []backupFile
	last := time.Date(2026, 12, 29, 22, 0, 0, 0, time.Local)
	for at := time.Date(2018, 1, 1, 22, 0, 0, 0, time.Local); !at.After(last); at = at.AddDate(0, 0, 1) {
		kept, _ = steps.retain(append(kept, archive(at)), at)
	}
	var want []string
	for i := range keptDays {
		want = append(want, last.AddDate(0, 0, -i).Format("2006-01-02 15h"))
	}
	for i := 1; i < keptMonths; i++ {
		want = append(want, time.Date(2026, time.Month(13-i), 0, 22, 0, 0, 0, time.Local).Format("2006-01-02 15h"))
	}
	for year := 2019; year < 2025; year++ { // the end of 2025 is one of the months
		want = append(want, fmt.Sprintf("%d-12-31 22h", year))
	}
	slices.Sort(want)
	if got := days(kept); !slices.Equal(got, want) {
		t.Fatalf("kept %d:\n%v\nwant %d:\n%v", len(got), got, len(want), want)
	}
	// Whatever was entered on a day can be undone from each of its backups until the next evening.
	busy := kept
	for hour := 8; hour <= 20; hour += 2 {
		at := time.Date(2026, 12, 30, hour, 0, 0, 0, time.Local)
		busy, _ = steps.retain(append(busy, archive(at)), at)
	}
	if got := days(busy); len(got) < 7 || !strings.HasPrefix(got[len(got)-7], "2026-12-30 08h") {
		t.Fatalf("the backups of the last day are gone: %v", got)
	}
	next := time.Date(2026, 12, 31, 21, 0, 0, 0, time.Local)
	busy, _ = steps.retain(append(busy, archive(next)), next)
	if got := days(busy); !slices.Equal(got[len(got)-3:], []string{"2026-12-29 22h", "2026-12-30 20h", "2026-12-31 21h"}) {
		t.Fatalf("a day later: %v", got)
	}

	gone := func(files ...backupFile) []string {
		_, out := steps.retain(files, last)
		return days(out)
	}
	// The first one of a new year takes the place of the oldest year and the oldest
	// day, also after two years without any or with a clock 70 years ahead.
	oldest := []string{want[0], want[len(want)-keptDays]}
	for _, at := range []time.Time{last.AddDate(0, 0, 3), last.AddDate(2, 0, 0), last.AddDate(70, 0, 0)} {
		if lost := gone(append(slices.Clone(kept), archive(at))...); !slices.Equal(lost, oldest) {
			t.Errorf("a backup of %v takes away %v, want %v", at.Year(), lost, oldest)
		}
	}
	// Moved to another disk, all of them carry the day of the move; their names still tell them apart.
	moved := slices.Clone(kept)
	for i := range moved {
		moved[i].At = last.AddDate(0, 0, 3)
	}
	if lost := gone(append(moved, archive(last.AddDate(0, 0, 5)))...); !slices.Equal(lost, oldest) {
		t.Errorf("after a move: %v", lost)
	}
	// An older one brought here to be restored stays for a day.
	brought := archive(time.Date(2021, 5, 5, 12, 0, 0, 0, time.Local))
	brought.At = last.Add(-time.Hour)
	if lost := gone(append(slices.Clone(kept), brought)...); len(lost) != 0 {
		t.Errorf("brought back and removed at once: %v", lost)
	}
	brought.At = last.AddDate(0, 0, -2)
	if lost := gone(append(slices.Clone(kept), brought)...); !slices.Equal(lost, []string{"2021-05-05 12h"}) {
		t.Errorf("two days later: %v", lost)
	}
	if kept, lost := steps.retain(nil, last); len(kept)+len(lost) != 0 {
		t.Error("archives out of nothing")
	}
}

// What an archive does not hold is known by its place in the audit log: also what
// was being saved while the archive was made. Signing in and the backups' own
// records are nothing new, and the archive of other books holds none of these.
func TestBackupKnowsWhatIsNotSaved(t *testing.T) {
	f := newTxFixture(t)
	ctx := t.Context()
	b := &backupWorker{db: f.owner.Config().ConnConfig.Copy(), service: ctx, storageDir: t.TempDir(), state: backupState{Last: map[string]backupHealth{},
		Schedules: map[string]backupSchedule{"local": {Cron: weeklyRun, Bookings: true, Since: backupNow()}}}}
	b.ready.Store(true)
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := f.owner.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	mark := func() *savedBooks {
		t.Helper()
		c, err := b.connect(ctx, b.db.Database)
		if err != nil {
			t.Fatal(err)
		}
		defer c.Close(ctx)
		tx, err := c.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
		if err != nil {
			t.Fatal(err)
		}
		defer tx.Rollback(ctx)
		saved, err := booksOf(ctx, tx)
		if err != nil || len(saved.Chains) != 2 || time.Since(saved.At).Abs() > time.Minute {
			t.Fatalf("how far an archive reaches: %+v, %v", saved, err)
		}
		return saved
	}
	save := func(saved *savedBooks) { b.state.Last["local"], b.entered = backupHealth{Saved: saved}, nil }
	entered := func() *enteredBooks {
		t.Helper()
		b.readEntered(backupNow())
		return b.entered["local"]
	}

	save(mark())
	exec("INSERT INTO sessions(token,username,expires,browser) VALUES($1,'leitung',now()+interval '1 hour','Synthetic')", uuid())
	exec("UPDATE users SET last_login_at=now(),otp_last=otp_last+1 WHERE name='leitung'")
	if err := b.audit("service/system", "Gestartet backup", "local"); err != nil {
		t.Fatal(err)
	}
	if err := b.recordArchive("service/system", strings.Repeat("ab", 32)); err != nil {
		t.Fatal(err)
	}
	if got := entered(); got != nil {
		t.Fatalf("a sign-in and the backup itself count as something new: %+v", got)
	}

	// Begun before the archive and committed after it, a change is not in it.
	late, err := f.owner.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer late.Rollback(ctx)
	if _, err = late.Exec(ctx, "SELECT set_config('bonfire.actor','leitung',true)"); err != nil {
		t.Fatal(err)
	}
	if _, err = late.Exec(ctx, "UPDATE users SET display_name='Synthetic name' WHERE name='leitung'"); err != nil {
		t.Fatal(err)
	}
	save(mark())
	if got := entered(); got != nil {
		t.Fatalf("not committed yet: %+v", got)
	}
	if err = late.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	if got := entered(); got == nil {
		t.Fatal("what was being saved during the backup counts as saved")
	}

	saved := mark()
	save(saved)
	f.atomic(f.app.years, "/api/years", fiscalYear{Name: "Synthetic backups", Starts: "2345-03-14", Ends: "2345-03-15"})
	first := entered()
	if first == nil || first.Last.Before(saved.At) || first.Last.Before(first.First) {
		t.Fatalf("a new fiscal year is not new: %+v after %v", first, saved.At)
	}
	if h := b.health("local", backupNow()); h.New == nil || h.Next == nil || !h.Next.Equal(first.Last.Add(bookingPause)) {
		t.Fatalf("no backup planned for it: %+v", h)
	}
	// An archive written while the log was read keeps the last word.
	newer := mark()
	save(newer)
	b.noteEntered("local", saved, first, true, backupNow())
	if b.entered["local"] != nil || entered() != nil {
		t.Fatal("an answer about the archive before counts for the new one")
	}

	// After a restore of earlier books the log is another one.
	for label, foreign := range map[string]*savedBooks{
		"no archive yet":       nil,
		"a damaged state file": {At: saved.At},
		"other books":          {At: saved.At, Chains: []chainEnd{newer.Chains[0], {newer.Chains[1].Lane, newer.Chains[1].Position, strings.Repeat("0", 64)}}},
		"longer books":         {At: saved.At, Chains: []chainEnd{newer.Chains[0], {newer.Chains[1].Lane, newer.Chains[1].Position + 1000, newer.Chains[1].Digest}}},
	} {
		save(foreign)
		noticed := entered()
		if noticed == nil || time.Since(noticed.First) > time.Minute {
			t.Fatalf("%s: %+v", label, noticed)
		}
		time.Sleep(time.Millisecond)
		if again := entered(); *again != *noticed {
			t.Fatalf("%s: noticed anew at each look", label)
		}
	}
	// S3 that lost its settings falls overdue all the same.
	b.state.Schedules["s3"] = backupSchedule{Cron: weeklyRun, Bookings: true, Since: backupNow()}
	b.readEntered(backupNow())
	if h := b.health("s3", backupNow().Add(time.Hour)); h.Enabled || h.Overdue < 40*60 {
		t.Fatalf("S3 without its settings: %+v", h)
	}
	// Without the choice the log is not read.
	b.state.Schedules["local"] = backupSchedule{Cron: weeklyRun}
	if got := entered(); got != nil {
		t.Fatalf("a plain schedule follows the log: %+v", got)
	}
}
