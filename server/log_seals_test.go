package main

import (
	"cmp"
	"context"
	"encoding/json"
	"fmt"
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
)

func TestSealNamesSayWhatTheyAre(t *testing.T) {
	at := time.Date(2027, 1, 2, 3, 20, 0, 0, time.UTC)
	operations, finance := strings.Repeat("ab", 32), strings.Repeat("c0", 32)
	for name, chains := range map[string][]chainEnd{
		"20270102T032000Z-operations-10456-" + operations + "-finance-7-" + finance + ".json": {{"Betrieb", 10456, operations}, {"Finanzen", 7, finance}},
		// Nothing was booked yet.
		"20270102T032000Z-operations-3-" + operations + "-finance-0-.json": {{"Betrieb", 3, operations}, {"Finanzen", 0, ""}},
	} {
		seal := logSeal{savedBooks: savedBooks{At: at, Chains: chains}}
		if seal.name() != name {
			t.Errorf("named %s, want %s", seal.name(), name)
		}
		if read, ok := readSeal(name); !ok || !read.At.Equal(at) || !slices.Equal(read.Chains, chains) {
			t.Errorf("%s reads as %+v, %v", name, read, ok)
		}
	}
	for _, name := range []string{"", "20270102T032000Z.json", "readme.txt",
		"20270102T032000Z-operations-10456-" + operations + "-finance-7-" + finance,
		"20270102T032000Z-operations-10456-" + operations + "-finance-7-.json",
		"20270102T032000Z-operations-0-" + operations + "-finance-7-" + finance + ".json",
		"20271302T032000Z-operations-10456-" + operations + "-finance-7-" + finance + ".json",
		"older/20270102T032000Z-operations-10456-" + operations + "-finance-7-" + finance + ".json",
	} {
		if read, ok := readSeal(name); ok {
			t.Errorf("%q is taken for a seal: %+v", name, read)
		}
	}
	if seal := (logSeal{savedBooks: savedBooks{At: at, Chains: []chainEnd{{"Finanzen", 7, finance}}}}); seal.name() == "" {
		t.Error("no name")
	} else if _, ok := readSeal(seal.name()); ok {
		t.Error("a log without one of its ends has a seal")
	}
}

// Whoever owns the database can write the end of the log anew so that it is right
// in itself. A seal that is kept elsewhere tells it, and only a restore that the
// worker made takes lines away rightly. Everything is taken back.
func TestSealsTellAlteredLinesFromARestore(t *testing.T) {
	f := newTxFixture(t)
	ctx := t.Context()
	tx, err := f.owner.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(context.Background())
	run := func(sql string, args ...any) {
		t.Helper()
		if _, err := tx.Exec(ctx, sql, args...); err != nil {
			t.Fatalf("%s: %v", sql, err)
		}
	}
	run("SET CONSTRAINTS ALL IMMEDIATE")
	var start time.Time
	if err = tx.QueryRow(ctx, "SELECT date_trunc('second',now())").Scan(&start); err != nil {
		t.Fatal(err)
	}
	after := func(hours int) time.Time { return start.Add(time.Duration(hours) * time.Hour) }
	const restored = "Wiederherstellung übernommen"
	type line struct {
		hours  int
		action string
	}
	add := func(lines ...line) {
		t.Helper()
		for _, l := range lines {
			run("INSERT INTO audit(at,username,action,subject) VALUES($1,'leitung',$2,'synthetic')", after(l.hours), l.action)
		}
	}
	// back takes the last lines away and sets the end of the chain back to before them.
	back := func(lines int) {
		t.Helper()
		run("SET LOCAL session_replication_role='replica'")
		run(`WITH gone AS (DELETE FROM audit_seals s USING audit_chain_heads h WHERE s.lane='Betrieb' AND h.lane=s.lane AND s.position>h.position-$1::int RETURNING s.audit_id)
			DELETE FROM audit WHERE id IN (SELECT audit_id FROM gone)`, lines)
		run(`UPDATE audit_chain_heads h SET position=s.position,digest=s.digest
			FROM (SELECT * FROM audit_seals WHERE lane='Betrieb' ORDER BY position DESC LIMIT 1) s WHERE h.lane=s.lane`)
		run("SET LOCAL session_replication_role='origin'")
	}
	seal := func(hours int) logSeal {
		t.Helper()
		ends, err := booksOf(ctx, tx)
		if err != nil {
			t.Fatal(err)
		}
		ends.At = after(hours)
		return logSeal{savedBooks: *ends, Kept: after(hours).Add(time.Second)}
	}
	check := func(label string, seals []logSeal, since, altered *time.Time, restores ...logGap) {
		t.Helper()
		compared, err := compareSeals(ctx, tx, seals)
		if err != nil || len(compared) != len(seals) {
			t.Fatalf("%s: %v, %v", label, compared, err)
		}
		// What was known before says nothing any more.
		got := &logSeals{Since: &start, Altered: &start}
		for _, r := range restores {
			got = got.restored(r.From, r.Until)
		}
		got.judge(compared, after(99))
		same := func(a, b *time.Time) bool { return a == nil && b == nil || a != nil && b != nil && a.Equal(*b) }
		if !same(got.Since, since) || !same(got.Altered, altered) {
			t.Errorf("%s: proved since %v, altered by %v; want %v, %v", label, got.Since, got.Altered, since, altered)
		}
	}
	// restore is one of an archive whose log ended at an hour, done at another.
	restore := func(end, done int) logGap { return logGap{after(end), after(done)} }
	add(line{1, "a"}, line{1, "b"})
	first := seal(2)
	add(line{3, "c"}, line{3, "d"})
	second := seal(4)
	both := []logSeal{second, first}
	check("no seal yet", []logSeal{}, nil, nil)
	check("nothing changed", both, &first.Kept, nil)
	// The storage says when a seal came there; its own clock may be behind.
	late, early := first, second
	late.Kept, early.Kept = after(90), after(-5)
	check("the earlier one came later", []logSeal{late, early}, &early.At, nil)
	for _, tc := range []struct {
		label          string
		gone           int
		then           []line
		since, altered *time.Time
		restores       []logGap
	}{
		{"new lines", 0, []line{{5, "e"}}, &first.Kept, nil, nil},
		{"lines taken away", 2, nil, &first.Kept, &second.At, nil},
		{"others in their place", 2, []line{{3, "x"}, {3, "y"}}, &first.Kept, &second.At, nil},
		{"and later ones too", 2, []line{{5, "x"}, {5, "y"}, {5, "z"}}, &first.Kept, &second.At, nil},
		{"an early line written anew", 4, []line{{1, "a"}, {1, "other"}, {3, "c"}, {3, "d"}}, nil, &first.At, nil},
		{"a restore", 2, []line{{5, restored}}, &first.Kept, nil, []logGap{restore(1, 5)}},
		{"a line that only says so", 2, []line{{5, restored}}, &first.Kept, &second.At, nil},
		// It wrote lines of its own before, and the worker stopped for hours before it could note it.
		{"a restore settled late", 2, []line{{5, "upgrade"}, {9, restored}, {9, "e"}}, &first.Kept, nil, []logGap{restore(1, 9)}},
		{"a restore made twice", 2, []line{{9, restored}}, &first.Kept, nil, []logGap{restore(1, 3), restore(1, 9)}},
		{"a restore of the whole log", 0, []line{{9, restored}}, &first.Kept, nil, []logGap{restore(3, 9)}},
		// What was altered before is told although a restore came later.
		{"a restore of altered lines", 4, []line{{1, "a"}, {1, "other"}, {3, "c"}, {6, restored}}, nil, &first.At, []logGap{restore(3, 6)}},
		// Each later line has the place of the one before it then.
		{"a restore after a line was taken away", 4, []line{{1, "a"}, {3, "c"}, {3, "d"}, {5, "e"}, {5, "f"}, {9, restored}}, nil, &first.At, []logGap{restore(5, 9)}},
		{"a restore before the seal", 2, []line{{3, restored}, {5, "e"}}, &first.Kept, &second.At, []logGap{restore(1, 3)}},
	} {
		run("SAVEPOINT change")
		back(tc.gone)
		add(tc.then...)
		check(tc.label, both, tc.since, tc.altered, tc.restores...)
		run("ROLLBACK TO SAVEPOINT change")
	}
	// Under a clock that was ahead, a restore excuses what was sealed until the clock was right again, and no seal after that.
	run("SAVEPOINT ahead")
	back(2)
	add(line{3, restored})
	compared, err := compareSeals(ctx, tx, both)
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		hours   []int
		altered *time.Time
	}{{[]int{4, 99}, nil}, {[]int{3, 4, 99}, &second.At}} {
		ahead := logSeals{Restored: []logGap{restore(1, 90)}}
		for _, hour := range tc.hours {
			ahead.judge(compared, after(hour))
			if (ahead.Altered == nil) != (tc.altered == nil) || ahead.Altered != nil && !ahead.Altered.Equal(*tc.altered) {
				t.Errorf("compared at %v, by %d: altered by %v, want %v", tc.hours, hour, ahead.Altered, tc.altered)
			}
		}
	}
	run("ROLLBACK TO SAVEPOINT ahead")
	// An earlier state was restored and sealed, then the log as it is here again. It
	// does not know of the time in between.
	run("SAVEPOINT aside")
	back(2)
	add(line{6, restored}, line{7, "aside"})
	aside := seal(8)
	run("ROLLBACK TO SAVEPOINT aside")
	check("a seal of another log", append(both, aside), &first.Kept, &aside.At)
	add(line{12, restored}, line{13, "e"})
	check("there and back", append(both, aside), &first.Kept, nil, restore(1, 6), restore(3, 12))
}

// testStorage is an S3 storage that keeps what comes in and lists it.
type testStorage struct {
	mu      sync.Mutex
	objects map[string]string
	kept    map[string]time.Time // when each came in, by its own clock, an hour ahead of the others
	refuse  string               // the method it refuses
	during  func()               // what happens while it takes a seal
	asked   int
}

func storageOf(t *testing.T, b *backupWorker) *testStorage {
	t.Helper()
	s := &testStorage{objects: map[string]string{}, kept: map[string]time.Time{}}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		s.mu.Lock()
		defer s.mu.Unlock()
		s.asked++
		w.Header().Set("Content-Type", "application/xml")
		if r.Method == s.refuse {
			w.WriteHeader(http.StatusForbidden)
			fmt.Fprint(w, "<Error><Code>AccessDenied</Code><Message>Synthetic</Message></Error>")
			return
		}
		switch r.Method {
		case http.MethodPut:
			body, _ := io.ReadAll(r.Body)
			key := strings.TrimPrefix(r.URL.Path, "/practice/")
			s.objects[key], s.kept[key] = string(body), time.Now().UTC().Add(time.Hour).Truncate(time.Millisecond)
			if s.during != nil {
				s.during()
			}
			w.Header().Set("ETag", `"0123456789abcdef0123456789abcdef"`)
		case http.MethodGet:
			prefix, delimiter := r.URL.Query().Get("prefix"), r.URL.Query().Get("delimiter")
			folders := map[string]bool{}
			fmt.Fprint(w, "<ListBucketResult><Name>practice</Name><IsTruncated>false</IsTruncated>")
			for key := range s.objects {
				rest, below := strings.CutPrefix(key, prefix)
				if !below {
					continue
				}
				if folder, _, deeper := strings.Cut(rest, "/"); deeper && delimiter != "" {
					folders[prefix+folder+"/"] = true
					continue
				}
				fmt.Fprintf(w, "<Contents><Key>%s</Key><LastModified>%s</LastModified><ETag>&quot;0123456789abcdef0123456789abcdef&quot;</ETag><Size>1</Size><StorageClass>STANDARD</StorageClass></Contents>",
					key, cmp.Or(s.kept[key], time.Now().UTC()).Format(time.RFC3339Nano))
			}
			for folder := range folders {
				fmt.Fprintf(w, "<CommonPrefixes><Prefix>%s</Prefix></CommonPrefixes>", folder)
			}
			fmt.Fprint(w, "</ListBucketResult>")
		default:
			http.Error(w, "unexpected operation", http.StatusMethodNotAllowed)
		}
	}))
	t.Cleanup(server.Close)
	for k, v := range map[string]string{"ENDPOINT": strings.TrimPrefix(server.URL, "http://"), "BUCKET": "practice", "ACCESS_KEY": "test-key", "SECRET_KEY": "test-secret", "PREFIX": "fire", "USE_SSL": "false", "REGION": "us-east-1"} {
		t.Setenv("BONFIRE_S3_"+k, v)
	}
	var err error
	if b.s3, b.bucket, b.prefix, err = newS3(); err != nil {
		t.Fatal(err)
	}
	return s
}

// keys lists what is stored, sorted.
func (s *testStorage) keys() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	keys := []string{}
	for key := range s.objects {
		keys = append(keys, key)
	}
	slices.Sort(keys)
	return keys
}

func (s *testStorage) change(change func()) {
	s.mu.Lock()
	defer s.mu.Unlock()
	change()
}

func TestLogIsSealedOnceADay(t *testing.T) {
	f := newTxFixture(t)
	ctx := t.Context()
	b := &backupWorker{db: f.owner.Config().ConnConfig.Copy(), service: ctx, storageDir: t.TempDir(), historyRead: true,
		state: backupState{Last: map[string]backupHealth{}, Schedules: map[string]backupSchedule{"local": {Cron: "@every 2400h", Since: backupNow()}}}}
	if b.sealStatus(backupNow()) != nil {
		t.Error("seals without an S3 storage")
	}
	told, storage := alertsOf(t, b), storageOf(t, b)
	status := func(at time.Time) string {
		t.Helper()
		b.mu.Lock()
		defer b.mu.Unlock()
		text, err := json.Marshal(b.sealStatus(at))
		if err != nil {
			t.Fatal(err)
		}
		return string(text)
	}
	round := func(at time.Time) {
		b.mu.Lock()
		b.sealDue(at)
		b.mu.Unlock()
		b.jobs.Wait()
	}
	// Each round finds a log that went on.
	line := func() {
		t.Helper()
		if err := b.audit("service/system", "Gestartet test", "s3"); err != nil {
			t.Fatal(err)
		}
	}
	metrics := func() string {
		w := httptest.NewRecorder()
		b.scheduleMetrics(w, httptest.NewRequest("GET", "/metrics", nil))
		return w.Body.String()
	}
	remind := func(at time.Time) []string {
		b.mu.Lock()
		b.remind(at)
		b.mu.Unlock()
		return told()
	}

	// At noon, far from the turn of the day.
	day := viennaTurn(backupNow(), 12, 0)
	round(day)
	b.ready.Store(true)
	b.active = true
	round(day)
	if storage.asked != 0 || b.state.Seals != nil {
		t.Fatalf("sealed before the start was done or while a job runs: %+v", b.state.Seals)
	}
	b.active = false
	// Where the worker cannot save the folder, nothing goes there, and after three days that is told.
	volume := b.storageDir
	b.storageDir = filepath.Join(volume, "missing")
	round(day.Add(-4 * 24 * time.Hour))
	if storage.asked != 0 || !b.unsealed(day) {
		t.Fatalf("without a place for its state: asked %d times, %+v", storage.asked, b.state.Seals)
	}
	b.storageDir = volume
	line()
	round(day)
	seals := b.state.Seals
	keys := storage.keys()
	if len(keys) != 1 || seals == nil || seals.At == nil || !seals.At.Equal(day) || seals.Since != nil || seals.Altered != nil {
		t.Fatalf("first seal: %q, %+v", keys, seals)
	}
	folder := "fire/" + sealFolder + seals.ID + "/"
	name, found := strings.CutPrefix(keys[0], folder)
	sealed, ok := readSeal(name)
	if !found || !ok {
		t.Fatalf("stored as %s", keys[0])
	}
	for _, end := range sealed.Chains {
		if want := f.value("SELECT position||' '||encode(digest,'hex') FROM audit_chain_heads WHERE lane=$1", end.Lane); want != fmt.Sprint(end.Position, " ", end.Digest) {
			t.Errorf("%s ends with %s, sealed %+v", end.Lane, want, end)
		}
	}
	installation := f.value("SELECT installation::text FROM backup_installation")
	if text := storage.objects[keys[0]]; !strings.Contains(text, installation) || strings.Contains(text, "service/system") || seals.Installation != installation {
		t.Errorf("the seal of %s says %s, the worker %+v", installation, text, seals)
	}
	saved, err := os.ReadFile(filepath.Join(b.storageDir, "state.json"))
	if err != nil || !strings.Contains(string(saved), seals.ID) {
		t.Fatalf("saved %s, %v", saved, err)
	}
	if got := status(day); !strings.Contains(got, `"late":false`) || !strings.Contains(got, `"altered":null`) {
		t.Errorf("status %s", got)
	}
	if got := metrics(); !strings.Contains(got, fmt.Sprintf("bonfire_audit_seal_timestamp_seconds %d\nbonfire_audit_seal_broken 0\n", day.Unix())) {
		t.Errorf("metrics %s", got)
	}
	// The list of the archives leaves the seals out.
	if files, err := b.archives(ctx, "s3", 1); err != nil || len(files) != 0 {
		t.Errorf("archives: %v, %v", files, err)
	}

	// Once a day, also right after a restart.
	asked := storage.asked
	line()
	round(day.Add(time.Minute))
	if storage.asked != asked || sealTurn(day.Add(time.Minute)).After(day) {
		t.Fatal("sealed again within the day")
	}
	// A time of the last seal or of the next try that is still to come, as after a clock that was wrong, holds nothing back,
	// and the time without a seal runs from when the clock is right. What a restore excuses goes by the database's clock,
	// whatever that of the worker says.
	back := day.Add(-20 * 24 * time.Hour)
	b.sealAfter, b.state.Seals.Restored = day.Add(sealRetry), []logGap{{back.Add(-time.Hour), time.Now().Add(48 * time.Hour)}}
	storage.change(func() { storage.refuse = http.MethodPut })
	round(back)
	if storage.asked == asked || !strings.Contains(metrics(), fmt.Sprintf("bonfire_audit_seal_timestamp_seconds %d\n", back.Unix())) || b.unsealed(back.Add(unsealedAfter)) || !b.unsealed(back.Add(unsealedAfter+time.Minute)) {
		t.Fatalf("the clock is right again and the storage refuses: asked %d times, %+v, %s", storage.asked, b.state.Seals, metrics())
	}
	if gap := b.state.Seals.Restored[0]; time.Until(gap.Until).Abs() > time.Minute {
		t.Errorf("a restore under a clock that was wrong excuses seals until %s", gap.Until)
	}
	storage.change(func() { storage.refuse = "" })
	b.state.Seals.Installation = "the first one"
	round(day.Add(-time.Minute))
	// Since when they prove the log the storage says, once it lists the first one. Whose log that is the first one says,
	// whatever the database names later.
	if keys = storage.keys(); len(keys) != 2 || b.state.Seals.Since == nil || !b.state.Seals.Since.Equal(storage.kept[keys[0]]) || b.state.Seals.Installation != "the first one" {
		t.Fatalf("after a clock that was wrong: %q, %+v", keys, b.state.Seals)
	}

	// While it is not settled which database a restore left as the live one, nothing is sealed or judged.
	pending := filepath.Join(volume, ".swap.json")
	if err := os.WriteFile(pending, []byte("{}"), 0o600); err != nil {
		t.Fatal(err)
	}
	asked = storage.asked
	round(day.Add(24 * time.Hour))
	if storage.asked != asked {
		t.Error("sealed beside a restore that is not settled")
	}
	if err := os.Remove(pending); err != nil {
		t.Fatal(err)
	}
	before, strange := status(day), logSeal{savedBooks: savedBooks{At: sealed.At.Add(-time.Hour), Chains: slices.Clone(sealed.Chains)}}
	strange.Chains[0].Digest = strings.Repeat("0", 64)
	storage.change(func() { storage.objects[folder+strange.name()] = "" })
	for label, restore := range map[string]func(){
		"while a restore ran":           func() { b.promoting = true },
		"the log from before a restore": func() { b.state.Seals = b.state.Seals.restored(day.Add(-72*time.Hour), day.Add(-47*time.Hour)) },
	} {
		b.state.Seals.Restored = []logGap{{day.Add(-72 * time.Hour), day.Add(-71 * time.Hour)}}
		taken := 0
		storage.change(func() {
			storage.during = func() {
				b.mu.Lock()
				defer b.mu.Unlock()
				taken++
				restore()
			}
		})
		round(day.Add(24 * time.Hour))
		if got := status(day); got != before || taken != 1 {
			t.Errorf("judged %s: %s, before %s, %d seals taken", label, got, before, taken)
		}
		storage.change(func() { storage.during = nil })
		b.promoting = false
	}
	// The log of another installation matches none of them, so its first seal begins a folder of its own.
	former, taken := b.state.Seals, 0
	former.Restored = nil
	storage.change(func() {
		storage.during = func() {
			b.mu.Lock()
			defer b.mu.Unlock()
			taken++
			b.state.Seals = nil
		}
	})
	round(day.Add(24 * time.Hour))
	storage.change(func() { storage.during = nil })
	if former.Altered != nil || b.state.Seals != nil || taken != 1 {
		t.Errorf("judged the log of another installation: %+v, %+v, %d seals taken", former, b.state.Seals, taken)
	}
	line()
	round(day.Add(24 * time.Hour))
	if s := b.state.Seals; s == nil || s.ID == former.ID || s.At == nil || s.Since != nil || s.Altered != nil {
		t.Errorf("the first seal of another log: %+v", s)
	}
	b.state.Seals = former
	storage.change(func() {
		for key := range storage.objects {
			if !slices.Contains(keys, key) {
				delete(storage.objects, key)
			}
		}
	})

	// The storage refuses: the worker waits for an hour, and after three days that is told.
	next := day.Add(24 * time.Hour)
	storage.change(func() { storage.refuse = http.MethodPut })
	round(next)
	asked = storage.asked
	round(next.Add(59 * time.Minute))
	if storage.asked != asked {
		t.Error("tried again within the hour")
	}
	if got := remind(next); len(got) != 0 {
		t.Errorf("told after a day: %q", got)
	}
	days := day.Add(unsealedAfter)
	round(days)
	if got := remind(days.Add(time.Minute)); len(got) != 1 || !strings.Contains(got[0], "nicht versiegelt") || !strings.Contains(status(days.Add(time.Minute)), `"late":true`) {
		t.Errorf("told after three days: %q, %s", got, status(days.Add(time.Minute)))
	}
	// It stays so while the next try runs, and is told once.
	b.sealing = true
	if got := status(days.Add(time.Hour)); !strings.Contains(got, `"late":true`) || len(remind(days.Add(time.Hour))) != 0 || b.state.Told["unsealed log"].IsZero() {
		t.Errorf("while the next try runs: %s, told %v", got, b.state.Told)
	}
	b.sealing = false
	storage.change(func() { storage.refuse = "" })
	line()
	round(days.Add(time.Hour))
	if got := status(days.Add(time.Hour)); !strings.Contains(got, `"late":false`) || len(storage.keys()) != 3 {
		t.Errorf("the storage answers again: %s, %q", got, storage.keys())
	}
	// A worker that was off for long tries first.
	b.sealTried = false
	if got := status(days.Add(240 * time.Hour)); !strings.Contains(got, `"late":false`) {
		t.Errorf("right after a start: %s", got)
	}

	// A seal in its own folder that the log does not match is told, also where the new
	// one does not get there. Another worker's and other files say nothing.
	other := logSeal{savedBooks: savedBooks{At: sealed.At.Add(-time.Hour), Chains: slices.Clone(sealed.Chains)}}
	other.Chains[0].Digest = strings.Repeat("0", 64)
	storage.change(func() {
		storage.objects["fire/"+sealFolder+"another/"+other.name()] = ""
		storage.objects[folder+"readme.txt"] = ""
	})
	later := days.Add(48 * time.Hour)
	line()
	round(later)
	if b.state.Seals.Altered != nil || len(remind(later)) != 0 {
		t.Fatalf("another worker's seal counts: %+v", b.state.Seals)
	}
	storage.change(func() { storage.objects[folder+other.name()], storage.refuse = "", http.MethodPut })
	later = later.Add(24 * time.Hour)
	round(later)
	if altered := b.state.Seals.Altered; altered == nil || !altered.Equal(other.At) {
		t.Fatalf("an altered log: %+v", b.state.Seals)
	}
	if got := remind(later); len(got) != 1 || !strings.Contains(got[0], "Audit-Log stimmt nicht") || !strings.Contains(metrics(), "bonfire_audit_seal_broken 1\n") ||
		strings.Contains(status(later), `"altered":null`) {
		t.Errorf("told %q, %s, %s", got, status(later), metrics())
	}
	// Whoever settled it takes the seal away, or a restore makes it count no longer.
	storage.change(func() { delete(storage.objects, folder+other.name()); storage.refuse = "" })
	line()
	round(later.Add(time.Hour))
	if b.state.Seals.Altered != nil || !strings.Contains(metrics(), "bonfire_audit_seal_broken 0\n") {
		t.Errorf("settled: %+v", b.state.Seals)
	}
	// A list that does not come changes nothing that is known.
	known := status(later)
	storage.change(func() { storage.refuse = http.MethodGet })
	round(later.Add(48 * time.Hour))
	if got := status(later); got != known {
		t.Errorf("without an answer: %s, before %s", got, known)
	}
	// A backup that is due each time the worker looks does not hold the seal back, nor does one that runs beside it: this
	// one would end at once, and counts as running from its start until the storage has the seal.
	storage.change(func() {
		storage.refuse = ""
		storage.during = func() {
			for begun, until := false, time.Now().Add(10*time.Second); !begun && time.Now().Before(until); time.Sleep(time.Millisecond) {
				b.mu.Lock()
				begun = b.state.Last["local"].LastAttempt != nil
				b.active = b.active || begun
				b.mu.Unlock()
			}
		}
	})
	if _, err := f.owner.Exec(ctx, "SELECT pg_advisory_lock(751036)"); err != nil {
		t.Fatal(err)
	}
	defer f.owner.Exec(ctx, "SELECT pg_advisory_unlock(751036)")
	b.keyDir = t.TempDir()
	if err := os.WriteFile(filepath.Join(b.keyDir, backupKeyName), make([]byte, 32), 0o600); err != nil {
		t.Fatal(err)
	}
	b.state.Seals, b.sealAfter = nil, time.Time{}
	b.state.Schedules["local"] = backupSchedule{Cron: "* * * * *", Since: backupNow().Add(-time.Hour)}
	b.tick()
	b.jobs.Wait()
	if s := b.state.Seals; s == nil || s.At == nil || b.state.Last["local"].LastAttempt == nil {
		t.Errorf("beside a backup that was due: %+v, %+v", s, b.state.Last)
	}
}
