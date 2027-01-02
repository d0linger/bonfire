package main

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/minio/minio-go/v7"
)

// A nightly backup that fails is tried again after 15 minutes, one hour and
// three hours. The next regular run starts anew, and a success ends it.
func TestFailedBackupIsRepeated(t *testing.T) {
	night := time.Date(2026, 3, 4, 2, 0, 0, 0, time.Local)
	b := &backupWorker{s3: &minio.Client{}, state: backupState{Last: map[string]backupHealth{},
		Schedules: map[string]backupSchedule{"local": {Cron: "0 2 * * *", Since: night.Add(-12 * time.Hour)}}}}
	attempt := func(at time.Time, cause error) backupHealth {
		t.Helper()
		planned := b.health("local", at)
		if !planned.Due || b.health("local", at.Add(-time.Second)).Due {
			t.Fatalf("not due exactly at %v: %+v", at, planned)
		}
		h := b.state.Last["local"]
		h.LastAttempt = &at
		h.scheduledStart(planned.RetryAt == nil)
		h.planRetry(b.state.Schedules["local"], at.Add(time.Minute), cause)
		b.state.Last["local"] = h
		return h
	}
	failure := io.ErrUnexpectedEOF
	at := night
	for i, wait := range backupRetryWaits {
		if h := attempt(at, failure); h.Tries != i+1 || h.RetryAt == nil {
			t.Fatalf("attempt %d: %+v", i+1, h)
		}
		at = at.Add(time.Minute + wait)
	}
	if h := attempt(at, failure); h.RetryAt != nil {
		t.Fatalf("a fourth repeat: %+v", h)
	}
	next := night.AddDate(0, 0, 1)
	if h := attempt(next, failure); h.Tries != 1 || h.RetryAt == nil {
		t.Fatalf("the next night: %+v", h)
	}

	// Only a worker that ran then repeats it: once the next regular run is due,
	// that one starts anew.
	if h := b.health("local", next.AddDate(0, 0, 1).Add(time.Hour)); !h.Due || h.RetryAt != nil {
		t.Errorf("a repeat of the night before: %+v", h)
	}
	b.state.Schedules["local"] = backupSchedule{}
	if h := b.health("local", next.Add(time.Hour)); h.Due || h.RetryAt != nil {
		t.Errorf("repeated without a schedule: %+v", h)
	}

	// No repeat where a regular run comes first or the schedule changed meanwhile.
	for label, s := range map[string]backupSchedule{
		"every ten minutes": {Cron: "*/10 * * * *", Since: night.AddDate(0, 0, -1)},
		"changed":           {Cron: "0 4 * * *", Since: night.Add(time.Second)},
		"switched off":      {Since: night.AddDate(0, 0, -1)},
	} {
		h := backupHealth{Tries: 1, LastAttempt: &night}
		if h.planRetry(s, night.Add(time.Minute), failure); h.RetryAt != nil {
			t.Errorf("%s: %+v", label, h)
		}
	}
	daily := backupSchedule{Cron: "0 2 * * *", Since: night.AddDate(0, 0, -1)}

	// What needs a person is not repeated.
	for _, cause := range []error{errBackupTooLarge, errBackupSpace} {
		h := backupHealth{Tries: 1, LastAttempt: &night}
		if h.planRetry(daily, night, cause); h.RetryAt != nil {
			t.Errorf("%v is repeated", cause)
		}
		if h.resumeRetry(daily, night); h.RetryAt != nil {
			t.Errorf("%v is repeated after a restart", cause)
		}
	}
	// A run the worker left unfinished is repeated, one started by hand is not.
	stopped, byHand := backupHealth{Tries: 1, LastAttempt: &night}, backupHealth{LastAttempt: &night}
	stopped.resumeRetry(daily, night)
	byHand.resumeRetry(daily, night)
	if stopped.RetryAt == nil || byHand.RetryAt != nil {
		t.Errorf("after a restart: %+v %+v", stopped, byHand)
	}
	later := night.Add(time.Hour)
	waiting := backupHealth{Tries: 2, RetryAt: &later}
	if waiting.resumeRetry(daily, night); !waiting.RetryAt.Equal(later) {
		t.Errorf("a run by hand moved the planned attempt: %+v", waiting)
	}
}

// A changed schedule calls off a repeat under the earlier one, also when a run
// by hand follows; a change that could not be saved leaves it.
func TestChangedScheduleCallsOffTheRepeat(t *testing.T) {
	unreachable, err := pgx.ParseConfig("postgres://nobody@127.0.0.1:1/none?sslmode=disable&connect_timeout=1")
	if err != nil {
		t.Fatal(err)
	}
	now := backupNow()
	attempt, again := now.Add(-5*time.Minute), now.Add(10*time.Minute)
	for _, tc := range []struct {
		label, cron, dir string
		kept             bool
	}{
		{"another time", "0 4 * * *", t.TempDir(), false},
		{"switched off", "", t.TempDir(), false},
		{"another retention", "0 2 * * *", t.TempDir(), true},
		{"not saved", "0 4 * * *", filepath.Join(t.TempDir(), "gone"), true},
	} {
		b := &backupWorker{db: unreachable, storageDir: tc.dir, state: backupState{
			Schedules: map[string]backupSchedule{"local": {Cron: "0 2 * * *", Days: 30, Since: now.AddDate(0, 0, -3)}},
			Last:      map[string]backupHealth{"local": {Tries: 1, RetryAt: &again, LastAttempt: &attempt}}}}
		if err := b.setSchedule(t.Context(), backupCommand{Target: "local", Cron: tc.cron, Days: 14}, "test"); err == nil {
			t.Fatalf("%s: saved without its audit record", tc.label)
		}
		if h := b.state.Last["local"]; (h.RetryAt != nil) != tc.kept || (h.Tries != 0) != tc.kept {
			t.Errorf("%s: %+v", tc.label, h)
		}
	}
}

// alertsOf collects what reaches the alert address.
func alertsOf(t *testing.T, b *backupWorker) func() []string {
	t.Helper()
	var mu sync.Mutex
	var got []string
	server := httptest.NewTLSServer(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		mu.Lock()
		defer mu.Unlock()
		for _, c := range r.Header.Get("Title") {
			if c > 127 {
				t.Errorf("the title is sent as a header and must be ASCII: %q", r.Header.Get("Title"))
			}
		}
		got = append(got, r.Header.Get("Title")+" | "+string(body))
	}))
	t.Cleanup(server.Close)
	b.alert = &backupAlert{url: server.URL, format: "ntfy", client: server.Client()}
	return func() []string {
		b.jobs.Wait()
		mu.Lock()
		defer mu.Unlock()
		out := got
		got = nil
		slices.Sort(out)
		return out
	}
}

// The first failure, the end of the repeats and a success after them are told,
// the failures between them are not.
func TestRepeatedBackupTellsWhatChanged(t *testing.T) {
	b := &backupWorker{}
	told := alertsOf(t, b)
	again := time.Date(2026, 3, 4, 2, 16, 0, 0, time.UTC)
	for _, tc := range []struct {
		label  string
		result backupResult
		before bool // the last run failed
		again  *time.Time
		want   []string
	}{
		{"first failure", backupResult{Outcome: "failed"}, false, &again, []string{"fehlgeschlagen", "Nächster Versuch um 02:16 UTC"}},
		{"another failure", backupResult{Outcome: "failed", Retry: 1}, true, &again, nil},
		{"the last failure", backupResult{Outcome: "failed", Retry: 3}, true, nil, []string{"Auch 3 Wiederholungen sind fehlgeschlagen"}},
		{"success after a failure", backupResult{Outcome: "ok", Retry: 2}, true, nil, []string{"Sicherung nachgeholt", "Kopie in den S3-Speicher"}},
		{"the next regular run after a failure", backupResult{Outcome: "ok"}, true, nil, []string{"Sicherung nachgeholt"}},
		{"written with a note after a failure", backupResult{Outcome: "warning", Retry: 1}, true, nil, []string{"Hinweis"}},
		{"plain success", backupResult{Outcome: "ok"}, false, nil, nil},
		{"failure by hand", backupResult{Outcome: "failed"}, false, nil, []string{"fehlgeschlagen"}},
	} {
		tc.result.Action, tc.result.Target = "backup", "s3"
		b.alertResult(tc.result, tc.before, tc.again)
		got := told()
		if (len(got) > 0) != (tc.want != nil) || len(got) > 1 {
			t.Errorf("%s: %q", tc.label, got)
			continue
		}
		for _, part := range tc.want {
			if !strings.Contains(got[0], part) {
				t.Errorf("%s: %q lacks %q", tc.label, got[0], part)
			}
		}
		if tc.result.Outcome == "warning" && strings.Contains(got[0], "fehlgeschlagen") {
			t.Errorf("%s: %q", tc.label, got[0])
		}
	}
}

// The forecast follows schedule, retention and the size of the newest archive.
func TestBackupSpaceForecast(t *testing.T) {
	now := time.Date(2026, 3, 4, 12, 0, 0, 0, time.Local)
	const size = 100 << 20
	files := func(days ...int) (out []backupFile) {
		for _, d := range days {
			out = append(out, backupFile{Bytes: size, At: now.AddDate(0, 0, -d)})
		}
		return out
	}
	// A month of them, moved to this disk today.
	var moved []backupFile
	for d := range 30 {
		name := "bonfire-" + now.AddDate(0, 0, -d).UTC().Format(archiveTime) + "-" + strings.Repeat("a", 32) + ".dump.enc"
		moved = append(moved, backupFile{Name: name, Bytes: size, At: now})
	}
	// room leaves space for so many archives above what a backup never uses.
	room := func(archives int) uint64 { return uint64(storageReserve + spaceStep + archives*size) }
	nightly := func(days int) backupSchedule { return backupSchedule{Cron: "0 2 * * *", Days: days} }
	for _, tc := range []struct {
		label string
		free  uint64
		files []backupFile
		s     backupSchedule
		low   bool
		days  int // until the first backup without room, -1 without a date
	}{
		{"grows without end", room(10), files(1), nightly(0), true, 10},
		{"beyond the horizon", room(40), files(1), nightly(0), false, -1},
		{"old ones make room", room(2), files(0, 1, 2, 3, 4, 5, 6, 7), nightly(7), false, -1},
		{"room until the retention starts", room(7), files(0), nightly(5), false, -1},
		{"too little for the retention", room(4), files(0), nightly(14), true, 4},
		{"no room now", storageReserve, files(0), nightly(7), true, 0},
		{"no archive yet", room(0), nil, nightly(7), false, -1},
		// After bookings as often as in the last week, and once a day at least.
		{"after bookings", room(10), files(1), backupSchedule{Cron: weeklyRun, Bookings: true}, true, 11},
		{"after many bookings", room(12), files(0, 0, 0, 1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4, 4, 5, 5, 5, 6, 6, 6), backupSchedule{Cron: weeklyRun, Bookings: true}, true, 4},
		{"in steps there is room", room(17), files(0), backupSchedule{Cron: weeklyRun, Bookings: true, Steps: true}, false, -1},
		{"in steps after a move", room(3), moved, backupSchedule{Cron: weeklyRun, Bookings: true, Steps: true}, false, -1},
		{"too little for the steps", room(8), files(0), backupSchedule{Cron: "0 2 * * *", Steps: true}, true, 8},
		{"by hand, enough", room(3), files(0), backupSchedule{}, false, -1},
		{"by hand, too little", room(2), files(0), backupSchedule{}, true, -1},
		{"by hand, full", 0, nil, backupSchedule{}, true, -1},
	} {
		got := forecastSpace(tc.free, 1<<40, tc.files, tc.s, now)
		days := -1
		if got.Full != nil {
			days = int(got.Full.Sub(now) / (24 * time.Hour))
		}
		if got.Low != tc.low || days != tc.days || got.Free != tc.free {
			t.Errorf("%s: low %v in %d days, want %v in %d", tc.label, got.Low, days, tc.low, tc.days)
		}
	}
	// A run every second is foreseen for a shorter time instead of keeping
	// millions of archives in mind.
	each := testing.AllocsPerRun(1, func() {
		forecastSpace(1<<40, 1<<40, []backupFile{{Bytes: 1 << 16, At: now}}, backupSchedule{Cron: "@every 1s", Days: 30}, now)
	})
	if each > 2*forecastRuns {
		t.Errorf("a run every second takes %v allocations", each)
	}
	begun := time.Now()
	forecastSpace(1<<40, 1<<40, []backupFile{{Bytes: 1 << 16, At: now}}, backupSchedule{Cron: "@every 1s", Steps: true}, now)
	if took := time.Since(begun); took > 5*time.Second {
		t.Errorf("a run every second kept in steps takes %v", took)
	}
	for _, tc := range []struct {
		full *time.Time
		want string
	}{{nil, "drei weitere"}, {new(now.Add(time.Hour)), "keinen ganzen Tag"}, {new(now.Add(30 * time.Hour)), "etwa einen Tag"}, {new(now.Add(75 * time.Hour)), "etwa 3 Tage"}} {
		if _, text := backupSpaceAlert(backupSpace{Free: 900 << 20, Full: tc.full}, now); !strings.Contains(text, tc.want) || !strings.Contains(text, "900 MB") {
			t.Errorf("%q lacks %q", text, tc.want)
		}
	}
}

// What no job can report is told once, again after a week, and anew once it
// was settled meanwhile; a restart does not repeat it.
func TestBackupRemindersAreToldOnce(t *testing.T) {
	now := backupNow().Truncate(time.Minute)
	start := now.Add(-30 * time.Hour)
	b := &backupWorker{storageDir: t.TempDir(), historyRead: true, state: backupState{Last: map[string]backupHealth{},
		Schedules: map[string]backupSchedule{"local": {Cron: "@every 24h", Since: start}, "s3": {Since: start}, "probe": {Since: start}}}}
	told := alertsOf(t, b)
	expect := func(label string, at time.Time, want ...string) {
		t.Helper()
		b.remind(at)
		got := told()
		if len(got) != len(want) {
			t.Fatalf("%s: %q", label, got)
		}
		for i := range want {
			if !strings.Contains(got[i], want[i]) {
				t.Fatalf("%s: %q lacks %q", label, got[i], want[i])
			}
		}
	}
	expect("exactly six hours late", now)
	expect("later", now.Add(time.Minute), "nicht gestartet")
	expect("told already", now.Add(time.Hour))
	saved, err := os.ReadFile(filepath.Join(b.storageDir, "state.json"))
	if err != nil {
		t.Fatal(err)
	}
	b.state = backupState{}
	if err = json.Unmarshal(saved, &b.state); err != nil {
		t.Fatal(err)
	}
	expect("after a restart", now.Add(2*time.Hour))
	expect("a week later", now.Add(8*24*time.Hour), "nicht gestartet")
	// An attempt that failed told so itself.
	tried := now.Add(8 * 24 * time.Hour)
	b.state.Last["local"] = backupHealth{Outcome: "failed", LastAttempt: &tried}
	expect("tried meanwhile", tried.Add(time.Hour))
	// A later run that did not start is told, although none succeeded since.
	missed := tried.Add(31 * time.Hour)
	expect("late once more", missed, "nicht gestartet")
	b.keyMissing = true
	expect("no key", missed.Add(30*24*time.Hour))
	b.keyMissing = false
	expect("the key is back", missed.Add(time.Hour))

	b.state.Schedules["local"] = backupSchedule{Since: start}
	b.space = &backupSpace{Low: true}
	expect("no schedule and no room", missed.Add(2*time.Hour), "Keine Sicherung", "Speicher wird knapp")
	// What is not known for a moment is not told again after it.
	b.space, b.historyRead = nil, false
	expect("nothing known", missed.Add(3*time.Hour))
	b.space, b.historyRead = &backupSpace{Low: true}, true
	expect("known again", missed.Add(4*time.Hour))
	b.space = &backupSpace{}
	expect("room again", missed.Add(5*time.Hour))
	b.space = &backupSpace{Low: true}
	expect("no room once more", missed.Add(6*time.Hour), "Speicher wird knapp")
	b.logBroken = true
	expect("the audit log was altered", missed.Add(7*time.Hour), "Audit-Log stimmt nicht")
	b.logBroken = false
	expect("an earlier state restored", missed.Add(8*time.Hour))
	// A seal it does not match is known although the database does not answer, and stays told until it does.
	altered := missed
	b.s3, b.historyRead, b.state.Seals = &minio.Client{}, false, &logSeals{At: &missed, Altered: &altered}
	expect("the log does not match its seal", missed.Add(8*time.Hour+time.Minute), "Audit-Log stimmt nicht")
	b.state.Seals.Altered = nil
	expect("it does again", missed.Add(8*time.Hour+2*time.Minute))
	b.state.Seals.Altered = &altered
	expect("and not once more, told already", missed.Add(8*time.Hour+3*time.Minute))
	b.s3, b.historyRead, b.state.Seals = nil, true, nil
	expect("settled", missed.Add(8*time.Hour+4*time.Minute))
	b.booksHeld = true
	expect("a figure of the books differs", missed.Add(9*time.Hour), "Eine Zahl weicht ab")
	b.booksHeld = false
	expect("it is settled", missed.Add(10*time.Hour))
	// Another job hides no schedule that waits: S3 is late while local jobs run.
	late := missed.Add(40 * 24 * time.Hour)
	b.active, b.historyRead = true, false
	b.state.Told = map[string]time.Time{"space": late}
	b.state.Schedules["s3"] = backupSchedule{Cron: "@every 24h", Since: late.Add(-31 * time.Hour)}
	b.heldUntil = late.Add(-time.Hour)
	expect("jobs could start only an hour ago", late)
	b.heldUntil = late.Add(-7 * time.Hour)
	expect("late beside a running job", late, "S3-Speicher")
	// What the address did not take is not told, and tried again an hour later.
	b.state.Told = map[string]time.Time{"space": late}
	address := b.alert.url
	b.alert.url = "https://127.0.0.1:1"
	expect("not delivered", late)
	b.alert.url = address
	if _, noted := b.state.Told["late s3"]; noted {
		t.Error("noted as told without delivery")
	}
	expect("within the hour", late.Add(59*time.Minute))
	expect("tried again", late.Add(time.Hour), "S3-Speicher")
}

// An archive written just before the worker stopped needs no repeat.
func TestWrittenArchiveNeedsNoRepeat(t *testing.T) {
	b := &backupWorker{storageDir: t.TempDir(), service: t.Context()}
	name := "bonfire-20260304T020000Z-" + uuid() + ".dump.enc"
	if err := os.WriteFile(filepath.Join(b.storageDir, name), nil, 0600); err != nil {
		t.Fatal(err)
	}
	before, after := time.Now().Add(-time.Minute), time.Now().Add(time.Minute)
	if !b.wroteArchive("local", &before) {
		t.Error("an archive written since is not seen")
	}
	for label, there := range map[string]bool{
		"an earlier archive":  b.wroteArchive("local", &after),
		"never started":       b.wroteArchive("local", nil),
		"another destination": b.wroteArchive("s3", &before),
		"a restore test":      b.wroteArchive("probe", &before),
	} {
		if there {
			t.Errorf("%s counts as written", label)
		}
	}
}

// Nothing plans a backup and none was made for a week: only then is that a
// finding, whoever made the last one.
func TestInstallationWithoutBackups(t *testing.T) {
	now := backupNow()
	ago := func(days int) *time.Time { return new(now.AddDate(0, 0, -days)) }
	for _, tc := range []struct {
		label  string
		cron   string
		since  int
		last   *time.Time
		listed time.Time
		unread bool
		want   bool
	}{
		{label: "never", since: 30, want: true},
		{label: "new installation", since: 0},
		{label: "second day", since: 2},
		{label: "scheduled", cron: "0 2 * * *", since: 30},
		{label: "by hand last week", since: 30, last: ago(6)},
		{label: "by hand long ago", since: 30, last: ago(8), want: true},
		{label: "by a script on the host", since: 30, listed: *ago(2)},
		{label: "the database was not asked yet", since: 30, unread: true},
	} {
		s := backupSchedule{Since: *ago(tc.since)}
		b := &backupWorker{historyRead: !tc.unread, lastListed: tc.listed, state: backupState{
			Schedules: map[string]backupSchedule{"local": s, "s3": {Since: s.Since, Cron: tc.cron}},
			Last:      map[string]backupHealth{"s3": {LastSuccess: tc.last}}}}
		if got := b.unprotected(now); got != tc.want {
			t.Errorf("%s: %v", tc.label, got)
		}
	}
}

// The copy counts for the key in use only, and for 180 days.
func TestKeyCopyIsDue(t *testing.T) {
	now := backupNow()
	key := []byte(strings.Repeat("k", backupKeySize))
	b := &backupWorker{key: key, state: backupState{Last: map[string]backupHealth{}}}
	due := func() any { return b.keyCopyStatus(now)["due"] }
	if due() != false {
		t.Error("due without a backup")
	}
	b.state.Last["s3"] = backupHealth{LastSuccess: &now}
	if due() != true {
		t.Error("never checked and not due")
	}
	b.state.KeyCopy = &backupKeyCopy{At: now.Add(-179 * 24 * time.Hour), Actor: "a", Print: keyPrint(key)}
	if status := b.keyCopyStatus(now); status["due"] != false || status["actor"] != "a" {
		t.Errorf("checked: %v", status)
	}
	b.state.KeyCopy.At = now.Add(-181 * 24 * time.Hour)
	if status := b.keyCopyStatus(now); status["due"] != true || status["at"] == nil {
		t.Errorf("checked long ago: %v", status)
	}
	b.state.KeyCopy.At = now
	b.key = []byte(strings.Repeat("n", backupKeySize))
	if status := b.keyCopyStatus(now); status["due"] != true || status["at"] != nil {
		t.Errorf("a copy of the key before: %v", status)
	}
	b.keyMissing = true
	if due() != false {
		t.Error("asks for a copy while the key itself is missing")
	}
}

// Another file, or a worker that cannot record the check, leaves nothing behind.
func TestKeyCopyIsRefused(t *testing.T) {
	unreachable, err := pgx.ParseConfig("postgres://nobody@127.0.0.1:1/none?sslmode=disable&connect_timeout=1")
	if err != nil {
		t.Fatal(err)
	}
	key := []byte(strings.Repeat("k", backupKeySize))
	b := &backupWorker{db: unreachable, service: t.Context(), storageDir: t.TempDir(), keyDir: t.TempDir()}
	path := filepath.Join(b.keyDir, backupKeyName)
	if err = os.WriteFile(path, key, 0o600); err != nil {
		t.Fatal(err)
	}
	send := func(print string) (int, string) {
		t.Helper()
		raw, err := json.Marshal(backupCommand{Action: "keycopy", Copy: print})
		if err != nil {
			t.Fatal(err)
		}
		answer := httptest.NewRecorder()
		b.command(answer, httptest.NewRequest("POST", "/", strings.NewReader(string(raw))))
		return answer.Code, answer.Body.String()
	}
	other := slices.Clone(key)
	other[7]++
	for _, print := range []string{"", "x", keyPrint(other), string(key)} {
		if code, text := send(print); code != http.StatusUnprocessableEntity || !strings.Contains(text, errOtherKeyCopy.Error()) {
			t.Errorf("%q: %d %s", print, code, text)
		}
	}
	if code, _ := send(keyPrint(key)); code != http.StatusServiceUnavailable || b.state.KeyCopy != nil {
		t.Errorf("without an audit record: %d %v", code, b.state.KeyCopy)
	}
	b.promoting = true
	if code, _ := send(keyPrint(key)); code != http.StatusConflict {
		t.Errorf("during a restore: %d", code)
	}
	b.promoting = false
	if err = os.Remove(path); err != nil {
		t.Fatal(err)
	}
	b.keyMissing = true
	if code, text := send(keyPrint(key)); code != http.StatusUnprocessableEntity || !strings.Contains(text, "missing") {
		t.Errorf("without a key: %d %s", code, text)
	}
}
