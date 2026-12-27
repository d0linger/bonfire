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
		h.planRetry(at.Add(time.Minute), cause)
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

	// A schedule changed or switched off since repeats nothing.
	pending := *b.state.Last["local"].RetryAt
	b.state.Schedules["local"] = backupSchedule{Cron: "0 4 * * *", Since: next.Add(10 * time.Minute)}
	if h := b.health("local", pending); h.Due || h.RetryAt != nil {
		t.Errorf("repeated under another schedule: %+v", h)
	}
	b.state.Schedules["local"] = backupSchedule{}
	if h := b.health("local", pending); h.Due || h.RetryAt != nil {
		t.Errorf("repeated without a schedule: %+v", h)
	}
	// A regular run that is due first takes the place of the repeat.
	b.state.Schedules["local"] = backupSchedule{Cron: "*/5 * * * *", Since: night}
	if h := b.health("local", pending); !h.Due || h.RetryAt != nil || !h.Next.Before(pending) {
		t.Errorf("the regular run waits for a repeat: %+v", h)
	}

	// What needs a person is not repeated.
	for _, cause := range []error{errBackupTooLarge, errBackupSpace} {
		h := backupHealth{Tries: 1}
		if h.planRetry(night, cause); h.RetryAt != nil {
			t.Errorf("%v is repeated", cause)
		}
		if h.resumeRetry(night); h.RetryAt != nil {
			t.Errorf("%v is repeated after a restart", cause)
		}
	}
	// A run the worker left unfinished is repeated, one started by hand is not.
	stopped, byHand := backupHealth{Tries: 1}, backupHealth{}
	stopped.resumeRetry(night)
	byHand.resumeRetry(night)
	if stopped.RetryAt == nil || byHand.RetryAt != nil {
		t.Errorf("after a restart: %+v %+v", stopped, byHand)
	}
	later := night.Add(time.Hour)
	waiting := backupHealth{Tries: 2, RetryAt: &later}
	if waiting.resumeRetry(night); !waiting.RetryAt.Equal(later) {
		t.Errorf("a run by hand moved the planned attempt: %+v", waiting)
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
		again  *time.Time
		want   []string
	}{
		{"first failure", backupResult{Outcome: "failed"}, &again, []string{"fehlgeschlagen", "Nächster Versuch um 02:16 UTC"}},
		{"another failure", backupResult{Outcome: "failed", Retry: 1}, &again, nil},
		{"the last failure", backupResult{Outcome: "failed", Retry: 3}, nil, []string{"Auch 3 Wiederholungen sind fehlgeschlagen"}},
		{"success after a failure", backupResult{Outcome: "ok", Retry: 2}, nil, []string{"Sicherung nachgeholt", "Kopie in den S3-Speicher"}},
		{"written with a note after a failure", backupResult{Outcome: "warning", Retry: 1}, nil, []string{"Hinweis"}},
		{"plain success", backupResult{Outcome: "ok"}, nil, nil},
		{"failure by hand", backupResult{Outcome: "failed"}, nil, []string{"fehlgeschlagen"}},
	} {
		tc.result.Action, tc.result.Target = "backup", "s3"
		b.alertResult(tc.result, tc.again)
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
	for _, tc := range []struct {
		full *time.Time
		want string
	}{{nil, "drei weitere"}, {new(now.Add(time.Hour)), "nächste Sicherung"}, {new(now.Add(30 * time.Hour)), "etwa einen Tag"}, {new(now.Add(75 * time.Hour)), "etwa 3 Tage"}} {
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
	b.state.Last["local"] = backupHealth{}
	expect("late once more", tried.Add(2*time.Hour), "nicht gestartet")
	b.keyMissing = true
	expect("no key", tried.Add(30*24*time.Hour))
	b.keyMissing = false

	b.state.Schedules["local"] = backupSchedule{Since: start}
	b.space = &backupSpace{Low: true}
	expect("no schedule and no room", tried.Add(3*time.Hour), "Keine Sicherung", "Speicher wird knapp")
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
	if err = os.Remove(path); err != nil {
		t.Fatal(err)
	}
	b.keyMissing = true
	if code, text := send(keyPrint(key)); code != http.StatusUnprocessableEntity || !strings.Contains(text, "missing") {
		t.Errorf("without a key: %d %s", code, text)
	}
}
