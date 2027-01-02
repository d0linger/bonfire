package main

import (
	"bytes"
	"context"
	"crypto/md5" // #nosec G501 -- the checksum S3 asks for, not a protection
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
)

// fakeS3 answers as a storage does that keeps what it is sent. tamper changes what
// it says of an object afterwards; refuse ends every request with this status.
type fakeS3 struct {
	mu      sync.Mutex
	objects map[string][]byte
	etags   map[string]string
	parts   map[int][]byte
	unsummed,
	refuse int
	tamper func(h http.Header) int
}

// sentTo reads what a request carries. Without TLS the client signs it in chunks,
// each behind a line with its length.
func sentTo(r *http.Request) ([]byte, error) {
	body, err := io.ReadAll(r.Body)
	if err != nil || !strings.HasPrefix(r.Header.Get("X-Amz-Content-Sha256"), "STREAMING-") {
		return body, err
	}
	var data []byte
	for {
		line, rest, _ := bytes.Cut(body, []byte("\r\n"))
		size, _, _ := strings.Cut(string(line), ";")
		n, err := strconv.ParseInt(size, 16, 64)
		if err != nil || n == 0 || int(n) > len(rest) {
			return data, err
		}
		data, body = append(data, rest[:n]...), bytes.TrimPrefix(rest[n:], []byte("\r\n"))
	}
}

func (f *fakeS3) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	key, q := strings.TrimPrefix(r.URL.Path, "/practice/"), r.URL.Query()
	body, err := sentTo(r)
	if err != nil || f.refuse != 0 {
		w.WriteHeader(max(f.refuse, http.StatusBadRequest))
		return
	}
	sum := md5.Sum(body) // #nosec G401 -- as above
	if r.Method == http.MethodPut && r.Header.Get("Content-Md5") != base64.StdEncoding.EncodeToString(sum[:]) {
		f.unsummed++
	}
	w.Header().Set("Content-Type", "application/xml")
	switch {
	case r.Method == http.MethodGet && key == "":
		fmt.Fprint(w, "<ListBucketResult><Name>practice</Name><IsTruncated>false</IsTruncated>")
		for name, data := range f.objects {
			at, _ := time.Parse(archiveTime, strings.TrimPrefix(name, "fire/bonfire-")[:len(archiveTime)])
			fmt.Fprintf(w, "<Contents><Key>%s</Key><LastModified>%s</LastModified><Size>%d</Size></Contents>", name, at.Format(time.RFC3339), len(data))
		}
		fmt.Fprint(w, "</ListBucketResult>")
	case r.Method == http.MethodPost && q.Has("uploads"):
		f.parts = map[int][]byte{}
		fmt.Fprintf(w, "<InitiateMultipartUploadResult><Bucket>practice</Bucket><Key>%s</Key><UploadId>1</UploadId></InitiateMultipartUploadResult>", key)
	case r.Method == http.MethodPut && q.Has("partNumber"):
		var part int
		_, _ = fmt.Sscan(q.Get("partNumber"), &part)
		f.parts[part] = body
		w.Header().Set("ETag", `"`+hex.EncodeToString(sum[:])+`"`)
	case r.Method == http.MethodPost && q.Has("uploadId"):
		var all, sums []byte
		for part := 1; part <= len(f.parts); part++ {
			one := md5.Sum(f.parts[part]) // #nosec G401 -- as above
			all, sums = append(all, f.parts[part]...), append(sums, one[:]...)
		}
		whole := md5.Sum(sums) // #nosec G401 -- as above
		f.objects[key], f.etags[key] = all, fmt.Sprintf("%x-%d", whole, len(f.parts))
		fmt.Fprintf(w, "<CompleteMultipartUploadResult><Bucket>practice</Bucket><Key>%s</Key><ETag>&quot;%s&quot;</ETag></CompleteMultipartUploadResult>", key, f.etags[key])
	case r.Method == http.MethodPut:
		f.objects[key], f.etags[key] = body, hex.EncodeToString(sum[:])
		w.Header().Set("ETag", `"`+f.etags[key]+`"`)
	case r.Method == http.MethodHead && f.objects[key] != nil:
		w.Header().Set("Content-Length", fmt.Sprint(len(f.objects[key])))
		w.Header().Set("Last-Modified", time.Now().UTC().Format(http.TimeFormat))
		w.Header().Set("ETag", `"`+f.etags[key]+`"`)
		if f.tamper != nil {
			if status := f.tamper(w.Header()); status != 0 {
				w.WriteHeader(status)
			}
		}
	default:
		http.NotFound(w, r)
	}
}

// withS3 gives a worker this storage as its S3.
func withS3(t *testing.T, b *backupWorker) *fakeS3 {
	t.Helper()
	f := &fakeS3{objects: map[string][]byte{}, etags: map[string]string{}}
	server := httptest.NewServer(f)
	t.Cleanup(server.Close)
	for k, v := range map[string]string{"ENDPOINT": strings.TrimPrefix(server.URL, "http://"), "BUCKET": "practice", "ACCESS_KEY": "test-key", "SECRET_KEY": "test-secret", "PREFIX": "fire", "USE_SSL": "false", "REGION": "us-east-1"} {
		t.Setenv("BONFIRE_S3_"+k, v)
	}
	var err error
	if b.s3, b.bucket, b.prefix, err = newS3(); err != nil {
		t.Fatal(err)
	}
	return f
}

func archiveOf(day int) string {
	return fmt.Sprintf("bonfire-202603%02dT020000Z-%s.dump.enc", day, uuid())
}

// The scheduled test takes the newest archive of the target whose last test is
// the longest ago, whoever started that one.
func TestRestoreTestsTakeTurns(t *testing.T) {
	now := backupNow()
	nightly := backupSchedule{Cron: "0 2 * * *", Since: now}
	b := &backupWorker{service: t.Context(), storageDir: t.TempDir(), state: backupState{
		Schedules: map[string]backupSchedule{}, Last: map[string]backupHealth{},
	}}
	b.seedTests(now)
	storage := withS3(t, b)
	expect := func(label string, want ...string) {
		t.Helper()
		if turn := b.testTurn(); !slices.Equal(turn, want) {
			t.Fatalf("%s: %v, want %v", label, turn, want)
		}
	}
	expect("nothing is scheduled", "local")
	b.state.Schedules["s3"] = nightly
	expect("nothing is in S3 yet", "local")
	b.state.Last["s3"] = backupHealth{LastSuccess: &now}
	expect("only copies in S3 are scheduled", "s3")
	b.state.Schedules["local"] = nightly
	expect("neither was tested", "local", "s3")

	// Without an archive anywhere there is nothing to test.
	if q := b.scheduledTest(); q != (backupCommand{}) {
		t.Fatalf("a test of %+v", q)
	}
	newest := map[string]string{"local": archiveOf(9), "s3": archiveOf(8)}
	for i, name := range []string{archiveOf(3), newest["local"]} {
		path := filepath.Join(b.storageDir, name)
		if err := os.WriteFile(path, []byte("archive"), 0o600); err != nil {
			t.Fatal(err)
		}
		if err := os.Chtimes(path, now, now.Add(time.Duration(i)*time.Hour)); err != nil {
			t.Fatal(err)
		}
	}
	for _, name := range []string{newest["s3"], archiveOf(2)} {
		storage.objects["fire/"+name] = []byte("archive")
	}
	test := func(target, outcome string) {
		t.Helper()
		q := b.scheduledTest()
		if q.Action != "probe" || q.Target != target || q.Name != newest[target] {
			t.Fatalf("a test of %+v, want %s %s", q, target, newest[target])
		}
		now = now.Add(time.Hour)
		b.noteTest(q.Target, "running", now)
		if outcome != "interrupted" {
			b.noteTest(q.Target, outcome, now)
		}
	}
	test("local", "ok")
	test("s3", "failed")
	// Neither the next one, of the other target, nor one that was interrupted
	// hides the failure.
	since := now
	for _, next := range [][2]string{{"local", "ok"}, {"s3", "interrupted"}, {"local", "ok"}} {
		test(next[0], next[1])
		if failed := b.tests(now)["s3"].Failed; failed == nil || !failed.Equal(since) {
			t.Fatalf("the failure is gone after %v: %+v", next, b.tests(now))
		}
	}
	if test("s3", "ok"); b.tests(now)["s3"].Failed != nil {
		t.Fatalf("the failure stays: %+v", b.tests(now))
	}
	// One started by hand has its turn as well, and so has a restore.
	b.noteTest("local", "running", now.Add(time.Minute))
	test("s3", "ok")
	b.noteTest("local", "ok", now.Add(time.Minute))
	test("s3", "ok")
	test("local", "ok")
	// A storage that does not answer leaves the test to the other target, and is
	// asked first the next time.
	storage.refuse = http.StatusForbidden
	test("local", "ok")
	storage.refuse = 0
	test("s3", "ok")
	// The local volume steps in without a schedule of its own, too: where S3 does
	// not answer and where nothing is left there.
	delete(b.state.Schedules, "local")
	expect("only copies in S3 are scheduled again", "s3")
	storage.refuse = http.StatusForbidden
	test("local", "ok")
	storage.refuse = 0
	test("s3", "ok")
	kept := storage.objects
	storage.objects = map[string][]byte{}
	test("local", "ok")
	storage.objects = kept
	test("s3", "ok")
	b.state.Schedules["local"] = nightly
	// A file uploaded for a test is nobody's turn.
	before := b.state.Tests["local"]
	b.noteTest("upload", "running", now.Add(time.Hour))
	if b.state.Tests["local"] != before || len(b.state.Tests) != 2 {
		t.Fatalf("an upload is counted: %+v", b.state.Tests)
	}
	// Without its settings S3 has none.
	b.s3 = nil
	expect("S3 without its settings", "local")
	if known := b.tests(now); len(known) != 1 || known["local"] != before {
		t.Fatalf("shown without S3: %+v", known)
	}
}

// A test that cannot open the archive failed. One during which the worker stops
// says nothing about it, so an earlier failure stays.
func TestStoppedRestoreTestChangesNoResult(t *testing.T) {
	cfg, err := pgx.ParseConfig("postgres://worker@127.0.0.1/bonfire?sslmode=disable")
	if err != nil {
		t.Fatal(err)
	}
	b := &backupWorker{db: cfg, storageDir: t.TempDir(), state: backupState{Schedules: map[string]backupSchedule{}, Last: map[string]backupHealth{}}}
	b.seedTests(backupNow())
	test := func(stops bool) backupTest {
		t.Helper()
		service, stop := context.WithCancel(t.Context())
		defer stop()
		b.service = service
		b.noteTest("local", "running", backupNow())
		cfg.DialFunc = func(context.Context, string, string) (net.Conn, error) {
			if stops {
				stop()
			}
			return nil, errors.New("out of reach")
		}
		b.run(backupCommand{Action: "probe", Target: "local", Name: archiveOf(1)}, "test", "probe", "JOB", backupSchedule{}, backupAttempt{}, nil)
		return b.state.Tests["local"]
	}
	if got := test(true); got.Tried == nil || got.Failed != nil || got.Passed != nil {
		t.Fatalf("stopped: %+v", got)
	}
	failed := test(false)
	if failed.Failed == nil || failed.Passed != nil || failed.Failed.Before(*failed.Tried) {
		t.Fatalf("failed: %+v", failed)
	}
	if got := test(true); got.Failed != failed.Failed || got.Passed != nil || got.Tried == failed.Tried {
		t.Fatalf("stopped after a failure: %+v, before %+v", got, failed)
	}
}

// A worker that stops right after the switch leaves its restore to the next start,
// which counts what was opened as a test, whichever database is the live one.
func TestSettledRestoreCountsAsTest(t *testing.T) {
	began := backupNow().Add(-time.Hour)
	job := backupResult{Job: "JOB", Action: "promote", Target: "s3", At: began, Name: archiveOf(1)}
	worker := func(dir string, failed time.Time) *backupWorker {
		b := &backupWorker{storageDir: dir}
		b.seedTests(began.Add(-48 * time.Hour))
		b.noteTest("local", "ok", began.Add(-24*time.Hour))
		b.noteTest("s3", "failed", failed)
		b.state.Seals = &logSeals{ID: "synthetic", Begun: began.Add(-48 * time.Hour)}
		return b
	}
	// record settles a restore, and gives what the next start reads.
	record := func(b *backupWorker, j swapJournal, live bool) (saved backupState) {
		t.Helper()
		if _, err := b.recordRestore(j, live); err != nil && !errors.Is(err, errBackupStatePublished) {
			t.Fatal(err)
		}
		raw, err := os.ReadFile(filepath.Join(b.storageDir, "state.json"))
		if err = errors.Join(err, json.Unmarshal(raw, &saved)); err != nil {
			t.Fatal(err)
		}
		return saved
	}
	// The log in the archive ended a day before the restore, which was over by a time on the database's clock.
	j := swapJournal{Job: job, LogEnd: began.Add(-24 * time.Hour), ended: began.Add(5 * time.Hour)}
	for _, live := range []bool{true, false} {
		// Settled late, it takes nothing back that a test found since.
		for _, failed := range []time.Time{began.Add(-time.Hour), began.Add(time.Minute)} {
			b := worker(t.TempDir(), failed)
			// Settled at the second attempt, it is still one restore.
			record(b, j, live)
			saved := record(b, j, live)
			got, counts := saved.Tests["s3"], failed.Before(began)
			if counts && (got.Failed != nil || got.Passed == nil || !got.Passed.Equal(began) || !got.Tried.Equal(began)) ||
				!counts && (got.Passed != nil || got.Failed == nil || !got.Failed.Equal(failed) || !got.Tried.Equal(failed)) {
				t.Errorf("live %t, failed at %v, restored at %v: %+v", live, failed, began, got)
			}
			if local := saved.Tests["local"]; local.Passed == nil || !local.Passed.Equal(began.Add(-24*time.Hour)) {
				t.Errorf("live %t: the other storage is counted: %+v", live, local)
			}
			// Seals of the day between tell nothing of a log that was restored.
			if gaps := saved.Seals.Restored; live && (len(gaps) != 1 || !gaps[0].From.Equal(j.LogEnd) || !gaps[0].Until.Equal(j.ended.Add(time.Second))) || !live && len(gaps) != 0 {
				t.Errorf("live %t: the log has the gaps %v", live, gaps)
			}
		}
	}
	// A journal of an earlier release does not say where the archive's log ended: no seal is excused then.
	if saved := record(worker(t.TempDir(), began.Add(-time.Hour)), swapJournal{Job: job}, true); len(saved.Seals.Restored) != 0 {
		t.Errorf("without the end of the log: %+v", saved.Seals)
	}
	// The log of another installation begins with new seals. One that was lost with its database and comes back keeps them.
	for _, c := range []struct {
		sealed, moved string
		live          bool
		gaps          int
	}{{"this", "another", true, -1}, {"this", "another", false, 0}, {"this", "this", true, 1}, {"", "another", true, -1}} {
		b, from := worker(t.TempDir(), began.Add(-time.Hour)), j
		b.state.Seals.Installation, from.Moved = c.sealed, c.moved
		gaps, saved := -1, record(b, from, c.live)
		if saved.Seals != nil {
			gaps = len(saved.Seals.Restored)
		}
		if gaps != c.gaps {
			t.Errorf("%+v: the seals are %+v", c, saved.Seals)
		}
	}
	// What could not be saved is not kept: the next attempt settles the restore.
	for _, moved := range []string{"", "another"} {
		b, from := worker(filepath.Join(t.TempDir(), "missing"), began.Add(-time.Hour)), j
		b.state.Probe, b.state.Recent, from.Moved = &backupReceipt{}, []backupResult{{Job: job.Job, Outcome: "running"}}, moved
		before, err := json.Marshal(b.state)
		if err != nil {
			t.Fatal(err)
		}
		_, failed := b.recordRestore(from, true)
		if after, err := json.Marshal(b.state); failed == nil || err != nil || !bytes.Equal(before, after) {
			t.Errorf("not saved (%v), yet changed: %s, before %s, %v", failed, after, before, err)
		}
	}
}

// The first start of this release knows from the history what the last one tested.
func TestEarlierRestoreTestsCount(t *testing.T) {
	now := backupNow()
	ago := func(days int) time.Time { return now.AddDate(0, 0, -days) }
	ran := func(target, outcome string, days int) backupResult {
		return backupResult{Action: "probe", Target: target, Outcome: outcome, At: ago(days)}
	}
	for _, tc := range []struct {
		label                 string
		recent                []backupResult
		receipt               *backupReceipt
		tried, passed, failed int
	}{
		{"never", []backupResult{{Action: "backup", Target: "s3", Outcome: "ok", At: ago(1)}, ran("local", "ok", 2), ran("upload", "ok", 3)}, nil, 0, 0, 0},
		{"passed twice", []backupResult{ran("s3", "ok", 4), ran("s3", "ok", 8), ran("s3", "failed", 9)}, nil, 4, 4, 0},
		{"with a note", []backupResult{ran("s3", "warning", 4)}, nil, 4, 4, 0},
		{"failed since", []backupResult{ran("local", "ok", 1), ran("s3", "failed", 4), ran("s3", "failed", 6), ran("s3", "ok", 9)}, nil, 4, 9, 4},
		{"known by its receipt", nil, &backupReceipt{Target: "s3", Name: "archive", At: ago(60)}, 60, 60, 0},
		{"a receipt of the other target", nil, &backupReceipt{Target: "local", At: ago(60)}, 0, 0, 0},
	} {
		b := &backupWorker{state: backupState{Recent: tc.recent, Probe: tc.receipt}}
		b.seedTests(now)
		got := b.state.Tests["s3"]
		for what, pair := range map[string]struct {
			at   *time.Time
			days int
		}{"tried": {got.Tried, tc.tried}, "passed": {got.Passed, tc.passed}, "failed": {got.Failed, tc.failed}} {
			if pair.at == nil != (pair.days == 0) || pair.at != nil && !pair.at.Equal(ago(pair.days)) {
				t.Errorf("%s: %s at %v, want %d days ago", tc.label, what, pair.at, pair.days)
			}
		}
		if !got.Since.Equal(now) {
			t.Errorf("%s: %+v", tc.label, got)
		}
		// A later start leaves it as it is.
		b.state.Recent, b.state.Probe = nil, nil
		if b.seedTests(now.Add(time.Hour)); b.state.Tests["s3"] != got {
			t.Errorf("%s: changed by the next start: %+v", tc.label, b.state.Tests["s3"])
		}
	}
}

// Whoever copies to S3 hears that no such copy was tested for 35 days, on the
// pages, in the metrics and at the alert address.
func TestUntestedOffsiteCopyIsReported(t *testing.T) {
	first := time.Date(2026, 3, 1, 12, 0, 0, 0, time.Local) // a Sunday
	days := func(n float64) time.Time { return first.Add(time.Duration(n * float64(24*time.Hour))) }
	earlier := first.AddDate(-1, 0, 0)
	b := &backupWorker{storageDir: t.TempDir(), state: backupState{
		Schedules: map[string]backupSchedule{"local": {Cron: "0 2 * * *", Since: earlier}, "s3": {Cron: "0 3 * * *", Since: earlier}, "probe": {Cron: "0 4 * * 0", Since: earlier}},
		Last:      map[string]backupHealth{"s3": {LastSuccess: &earlier}},
	}}
	b.seedTests(first)
	withS3(t, b)
	untested := func(at time.Time) int { return b.tests(at)["s3"].Untested }
	expect := func(label string, at time.Time, want int) {
		t.Helper()
		if got := untested(at); got != want || (want > 0) != b.offsiteUntested(at) {
			t.Errorf("%s: %d days, want %d", label, got, want)
		}
		if b.tests(at)["local"].Untested != 0 {
			t.Errorf("%s: the local volume is said to be untested", label)
		}
	}
	// The time begins with the release that watches it.
	expect("34 days after the update", days(34), 0)
	expect("36 days after the update", days(36), 36)
	metrics := func() string {
		w := httptest.NewRecorder()
		b.scheduleMetrics(w, httptest.NewRequest("GET", "/metrics", nil))
		return w.Body.String()
	}
	if got := metrics(); !strings.Contains(got, "bonfire_backup_test_success_timestamp_seconds{target=\"s3\"} 0\n") {
		t.Errorf("no metric of a copy never tested: %s", got)
	}

	// One that passed long before the update is no reason to warn right after it.
	long := first.AddDate(0, 0, -60)
	b.state.Tests["s3"] = backupTest{Since: first, Passed: &long}
	expect("tested before the update", days(34), 0)
	expect("tested before the update and not since", days(36), 96)

	passed := days(20)
	b.noteTest("s3", "ok", passed)
	expect("tested on the 20th day", days(54), 0)
	expect("not tested since", days(56), 36)
	b.noteTest("s3", "failed", days(55))
	expect("a test that failed", days(56), 36)
	if got := metrics(); !strings.Contains(got, fmt.Sprintf("bonfire_backup_test_success_timestamp_seconds{target=\"s3\"} %d\n", passed.Unix())) ||
		!strings.Contains(got, "bonfire_backup_test_overdue_seconds{target=\"s3\"} ") {
		t.Errorf("no metric of the last test: %s", got)
	}
	told := alertsOf(t, b)
	b.heldUntil = days(1000)
	b.remind(days(54))
	if got := told(); len(got) != 0 {
		t.Errorf("told too early: %q", got)
	}
	b.active = true
	b.remind(days(56))
	b.active = false
	if got := told(); len(got) != 0 {
		t.Errorf("told while a job runs, which may be the test: %q", got)
	}
	b.remind(days(56))
	if got := told(); len(got) != 1 || !strings.Contains(got[0], "S3-Speicher") {
		t.Errorf("not told: %q", got)
	}

	// Monthly tests take two months to come back to S3.
	b.state.Schedules["probe"] = backupSchedule{Cron: "0 4 1 * *", Since: earlier}
	second := time.Date(2026, 5, 1, 4, 0, 0, 0, time.Local)
	if at := passed; at.Month() != time.March {
		t.Fatalf("the test needs a day in March, not %v", at)
	}
	expect("before its second turn", second.Add(23*time.Hour), 0)
	expect("after its second turn", second.Add(25*time.Hour), int(second.Add(25*time.Hour).Sub(passed)/(24*time.Hour)))
	// Tests by hand only are watched as well.
	b.state.Schedules["probe"] = backupSchedule{Since: earlier}
	expect("by hand only", days(56), 36)

	// A schedule for S3 switched on later has its own 35 days.
	b.state.Tests["s3"] = backupTest{Since: first}
	b.state.Schedules["s3"] = backupSchedule{Cron: "0 3 * * *", Since: days(100)}
	expect("a new schedule", days(134), 0)
	expect("a new schedule, not tested", days(136), 36)
	for label, change := range map[string]func(){
		"no schedule for S3": func() { b.state.Schedules["s3"] = backupSchedule{Since: earlier} },
		"nothing in S3":      func() { b.state.Last["s3"] = backupHealth{} },
		"tests on the host":  func() { t.Setenv("BONFIRE_BACKUP_OPERATOR_ONLY", "true") },
		"no S3":              func() { b.s3 = nil },
	} {
		kept, copies, client := b.state.Last["s3"], b.state.Schedules["s3"], b.s3
		change()
		if b.offsiteUntested(days(136)) || strings.Contains(metrics(), "bonfire_backup_test_") {
			t.Errorf("%s: a test is missed", label)
		}
		b.state.Last["s3"], b.state.Schedules["s3"], b.s3 = kept, copies, client
		t.Setenv("BONFIRE_BACKUP_OPERATOR_ONLY", "false")
	}
}

// An upload carries its checksum, whole or in parts, and counts only where the
// storage then holds the same.
func TestUploadIsReadBack(t *testing.T) {
	b := &backupWorker{}
	storage := withS3(t, b)
	small, large := filepath.Join(t.TempDir(), "small"), filepath.Join(t.TempDir(), "large")
	for path, size := range map[string]int{small: 1000, large: 17 << 20} {
		if err := os.WriteFile(path, bytes.Repeat([]byte("bonfire "), size/8), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	status := func(code int) func(http.Header) int { return func(http.Header) int { return code } }
	set := func(name, value string) func(http.Header) int {
		return func(h http.Header) int { h.Set(name, value); return 0 }
	}
	other := `"` + strings.Repeat("0", 32) + `"`
	for _, tc := range []struct {
		label, path, want string
		tamper            func(http.Header) int
		fails             bool
	}{
		{"in one piece", small, uploadSame, nil, false},
		{"in parts", large, uploadSame, nil, false},
		{"in parts, with a checksum of the whole file later", large, uploadSize, set("ETag", other), false},
		{"without a checksum", small, uploadSize, set("ETag", ""), false},
		{"a key that may not read", small, uploadUnread, status(http.StatusForbidden), false},
		{"shorter", small, "", set("Content-Length", "999"), true},
		{"other bytes", small, "", set("ETag", other), true},
		{"other bytes in parts", large, "", set("ETag", `"`+strings.Repeat("0", 32)+`-2"`), true},
		{"gone", small, "", status(http.StatusNotFound), true},
	} {
		storage.tamper = tc.tamper
		name := archiveOf(1)
		got, err := b.putS3(t.Context(), name, tc.path)
		if got != tc.want || tc.fails != errors.Is(err, errUploadDiffers) || !tc.fails && err != nil {
			t.Errorf("%s: %q, %v", tc.label, got, err)
		}
		sent, _ := os.ReadFile(tc.path)
		if !bytes.Equal(storage.objects["fire/"+name], sent) {
			t.Errorf("%s: %d bytes arrived of %d", tc.label, len(storage.objects["fire/"+name]), len(sent))
		}
	}
	if storage.unsummed != 0 {
		t.Errorf("%d uploads or parts without their checksum", storage.unsummed)
	}
	if text := safeBackupError(errUploadDiffers); text != errUploadDiffers.Error() {
		t.Errorf("the reason is not shown: %q", text)
	}
}

// What an earlier release reads of the state file is where it was, and the new
// part survives a restart.
func TestRestoreTestsAreSaved(t *testing.T) {
	at := backupNow()
	b := &backupWorker{storageDir: t.TempDir(), state: backupState{Last: map[string]backupHealth{"s3": {LastSuccess: &at, Upload: uploadSame}}}}
	b.seedTests(at)
	b.noteTest("s3", "running", at)
	b.noteTest("s3", "ok", at)
	b.noteTest("s3", "failed", at)
	if err := b.persist(); err != nil && !errors.Is(err, errBackupStatePublished) {
		t.Fatal(err)
	}
	raw, err := os.ReadFile(filepath.Join(b.storageDir, "state.json"))
	if err != nil {
		t.Fatal(err)
	}
	var state backupState
	var plain struct {
		Last  map[string]json.RawMessage `json:"last"`
		Tests map[string]map[string]any  `json:"tests"`
	}
	if err = errors.Join(json.Unmarshal(raw, &state), json.Unmarshal(raw, &plain)); err != nil {
		t.Fatal(err)
	}
	if state.Last["s3"].Upload != uploadSame {
		t.Errorf("read back as %+v", state)
	}
	for what, read := range map[string]*time.Time{"tried": state.Tests["s3"].Tried, "passed": state.Tests["s3"].Passed, "failed": state.Tests["s3"].Failed} {
		if read == nil || !read.Equal(at) {
			t.Errorf("%s: %v read back as %v", what, at, read)
		}
	}
	if _, known := plain.Last["probe s3"]; known || len(plain.Last) != 1 || plain.Tests["s3"]["untested"] != nil {
		t.Errorf("written as %s", raw)
	}
}
