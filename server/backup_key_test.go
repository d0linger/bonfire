package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/minio/minio-go/v7"
)

// A worker whose key is gone starts and answers, but takes no backup and
// makes no key of its own. The key put back works without a restart.
func TestLostBackupKeyHoldsJobsBack(t *testing.T) {
	unreachable, err := pgx.ParseConfig("postgres://nobody@127.0.0.1:1/none?sslmode=disable&connect_timeout=1")
	if err != nil {
		t.Fatal(err)
	}
	archive := "bonfire-20260101T000000Z-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.dump.enc"
	for _, left := range []string{"state.json", archive} {
		b := &backupWorker{db: unreachable, service: t.Context(), storageDir: t.TempDir(), keyDir: t.TempDir(), s3: &minio.Client{},
			state: backupState{Last: map[string]backupHealth{}, Probe: &backupReceipt{Target: "local", Name: archive, At: time.Now(), Manifest: backupManifest{Installation: "test"}}}}
		if err := os.WriteFile(filepath.Join(b.storageDir, left), []byte("{}"), 0o600); err != nil {
			t.Fatal(err)
		}
		path := filepath.Join(b.keyDir, backupKeyName)
		if err := b.loadKey(t.Context()); err != nil {
			t.Fatalf("%s: the worker does not start without its key: %v", left, err)
		}
		missing := func() bool {
			t.Helper()
			answer := httptest.NewRecorder()
			b.status(answer, httptest.NewRequest("GET", "/?files=none", nil))
			var status struct {
				KeyMissing *bool `json:"keyMissing"`
			}
			if err := json.Unmarshal(answer.Body.Bytes(), &status); err != nil || status.KeyMissing == nil {
				t.Fatalf("the status says nothing about the key: %s (%v)", answer.Body, err)
			}
			return *status.KeyMissing
		}
		if files, err := os.ReadDir(b.keyDir); err != nil || len(files) != 0 || !missing() {
			t.Fatalf("%s: a lost key was replaced: %v %v", left, files, err)
		}
		jobs := []struct {
			actor string
			q     backupCommand
		}{
			{"test", backupCommand{Action: "backup", Target: "local"}},
			{"test", backupCommand{Action: "probe", Target: "local", Name: archive}},
			{"test", backupCommand{Action: "promote", Target: "local", Name: archive, Confirmation: "RESTORE"}},
			{operatorActor, backupCommand{Action: "restore", Target: "local", Name: archive, Confirmation: "RESTORE"}},
		}
		refused := func(want bool) {
			t.Helper()
			for _, job := range jobs {
				if _, err := b.startIfDue(job.q, job.actor, ""); errors.Is(err, errBackupKeyMissing) != want {
					t.Errorf("%s: %s without a key: %v, held back %v", left, job.q.Action, err, want)
				}
			}
		}
		refused(true)
		// The connection to S3 can be tested all the same.
		if _, err := b.startIfDue(backupCommand{Action: "test", Target: "s3"}, "test", ""); errors.Is(err, errBackupKeyMissing) {
			t.Error("the test of the S3 connection waits for the key")
		}
		// A copy cut short, or still being written, is no key.
		if err := os.WriteFile(path, make([]byte, 31), 0o600); err != nil {
			t.Fatal(err)
		}
		refused(true)
		key := bytes.Repeat([]byte{7}, 32)
		if err := os.WriteFile(path, key, 0o600); err != nil {
			t.Fatal(err)
		}
		refused(false)
		if missing() || !bytes.Equal(b.archiveKey(), key) {
			t.Fatalf("%s: the key put back is not in use", left)
		}
		// Had it been the wrong one, the right one after it is used as well;
		// a file that holds none for a moment takes nothing away.
		right := bytes.Repeat([]byte{8}, 32)
		for _, content := range [][]byte{right, right[:8]} {
			if err := os.WriteFile(path, content, 0o600); err != nil {
				t.Fatal(err)
			}
			refused(false)
			if missing() || !bytes.Equal(b.archiveKey(), right) {
				t.Fatalf("%s: with %d bytes in place, the replaced key is not in use", left, len(content))
			}
		}
		if err := os.WriteFile(path, key, 0o600); err != nil {
			t.Fatal(err)
		}
		// So it is from the start, and a damaged one is told, not replaced.
		again := &backupWorker{storageDir: b.storageDir, keyDir: b.keyDir}
		if err := again.loadKey(t.Context()); err != nil || again.keyMissing || !bytes.Equal(again.key, key) {
			t.Fatalf("%s: the key in place is not used: %v", left, err)
		}
		if err := os.WriteFile(path, key[:8], 0o600); err != nil {
			t.Fatal(err)
		}
		damaged := &backupWorker{storageDir: t.TempDir(), keyDir: b.keyDir}
		if err := damaged.loadKey(t.Context()); err != nil || !damaged.keyMissing {
			t.Fatalf("%s: a damaged key was accepted: %v", left, err)
		}
		if raw, err := os.ReadFile(path); err != nil || len(raw) != 8 {
			t.Fatalf("%s: a damaged key was replaced: %v", left, err)
		}
	}
}

// The copy of another key, put in place by mistake, would seal archives that
// the right one does not open. It holds jobs back like a missing one, at the
// start and while the worker runs, as long as an archive here tells the two
// apart, and the alert address hears of it once.
func TestForeignBackupKeyHoldsJobsBack(t *testing.T) {
	var alerts atomic.Int32
	address := httptest.NewTLSServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { alerts.Add(1) }))
	defer address.Close()
	right, wrong := bytes.Repeat([]byte{7}, backupKeySize), bytes.Repeat([]byte{8}, backupKeySize)
	b := &backupWorker{storageDir: t.TempDir(), keyDir: t.TempDir(), alert: &backupAlert{url: address.URL, format: "ntfy", client: address.Client()}}
	put := func(content []byte) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(b.keyDir, backupKeyName), content, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	keep := func(day string, content []byte) string {
		t.Helper()
		name := filepath.Join(b.storageDir, "bonfire-"+day+"T000000Z-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.dump.enc")
		if err := os.WriteFile(name, content, 0o600); err != nil {
			t.Fatal(err)
		}
		return name
	}
	sealed := func(key []byte) []byte {
		t.Helper()
		var out bytes.Buffer
		if err := sealBackup(strings.NewReader("PGDMP synthetic"), &out, key, backupManifest{Installation: "test", DataHash: "test"}); err != nil {
			t.Fatal(err)
		}
		return out.Bytes()
	}
	started := func(want bool) {
		t.Helper()
		again := &backupWorker{storageDir: b.storageDir, keyDir: b.keyDir}
		if err := again.loadKey(t.Context()); err != nil || again.keyMissing == want {
			t.Fatalf("a start with this key: %v, held back %v", err, again.keyMissing)
		}
	}

	// Neither the earlier format tells, nor a file cut off in its manifest or
	// damaged before it.
	put(wrong)
	started(true)
	keep("20260101", append([]byte("BONFIRE1"), make([]byte, 64)...))
	damaged := sealed(right)
	clear(damaged[len(backupMagic)+32:][:4])
	for _, content := range [][]byte{nil, damaged[:len(backupMagic)], sealed(right)[:44], sealed(right)[:60], damaged} {
		keep("20260102", content)
		started(true)
	}

	// One of another installation lies among the archives of this one.
	another := bytes.Repeat([]byte{9}, backupKeySize)
	own := keep("20260103", sealed(right))
	keep("20260104", sealed(another))
	started(false)
	if err := b.loadKey(t.Context()); err != nil {
		t.Fatal(err)
	}
	for turn := int32(1); turn <= 2; turn++ {
		// From the start on, then while the right one is in use.
		for range 2 {
			b.tellKey()
		}
		b.jobs.Wait()
		if b.haveKey() || bytes.Equal(b.key, wrong) || alerts.Load() != turn {
			t.Fatalf("turn %d: a key that opens none of the archives is in use, or was told %d times", turn, alerts.Load())
		}
		put(right)
		started(true)
		// Seen by a question for the status alone, before the next tick.
		if !b.haveKey() || !bytes.Equal(b.key, right) {
			t.Fatalf("turn %d: the right copy is not in use", turn)
		}
		put(wrong)
	}

	// A job ends with the key it began with, whatever is put in place meanwhile.
	for _, key := range [][]byte{another, right} {
		b.active = true
		put(key)
		if !b.haveKey() || bytes.Equal(b.key, key) {
			t.Fatal("the key was changed under a running job")
		}
		b.active = false
		if !b.haveKey() || !bytes.Equal(b.key, key) {
			t.Fatal("the key put in place under a job is not in use after it")
		}
	}
	put(wrong)

	// While the archives cannot be read, nothing tells whose key this is: the
	// one in use stays, and a start waits, also with the right one.
	archives := b.storageDir
	b.storageDir = filepath.Join(b.keyDir, backupKeyName)
	if !b.haveKey() || !bytes.Equal(b.key, right) {
		t.Fatal("a key that could not be tried is in use")
	}
	started(false)
	put(right)
	started(false)
	b.storageDir = archives
	started(true)
	put(wrong)
	if b.haveKey() {
		t.Fatal("a key put in place meanwhile was not tried later")
	}

	// Without a copy the operator makes a new key on purpose and puts the
	// sealed archives aside. The next archive is sealed with it.
	aside := filepath.Join(b.storageDir, "verschlossen")
	if err := os.Mkdir(aside, 0o700); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{own, strings.Replace(own, "20260103", "20260104", 1)} {
		if err := os.Rename(name, filepath.Join(aside, filepath.Base(name))); err != nil {
			t.Fatal(err)
		}
	}
	if !b.haveKey() || !bytes.Equal(b.key, wrong) {
		t.Fatal("a new key made on purpose is not in use")
	}
	keep("20260105", sealed(wrong))
	started(true)
}

// Only an installation that never took a backup gets a key: the database
// tells one whose two worker volumes are both new from a first start.
func TestBackupKeyOfANewInstallation(t *testing.T) {
	f := newTxFixture(t)
	name := "bf_key_test_" + strings.ReplaceAll(uuid(), "-", "")
	if _, err := f.owner.Exec(t.Context(), "CREATE DATABASE "+dbIdent(name)); err != nil {
		t.Fatal(err)
	}
	defer func() {
		if _, err := f.owner.Exec(t.Context(), "DROP DATABASE "+dbIdent(name)+" WITH (FORCE)"); err != nil {
			t.Errorf("remove test database: %v", err)
		}
	}()
	cfg := f.owner.Config().ConnConfig.Copy()
	cfg.Database = name
	start := func() *backupWorker {
		t.Helper()
		b := &backupWorker{db: cfg, storageDir: t.TempDir(), keyDir: t.TempDir()}
		if err := b.loadKey(t.Context()); err != nil {
			t.Fatal(err)
		}
		return b
	}
	made := start()
	files, err := os.ReadDir(made.keyDir)
	if err != nil || len(files) != 1 || made.keyMissing || len(made.key) != backupKeySize || bytes.Equal(made.key, make([]byte, backupKeySize)) {
		t.Fatalf("an empty database got no key: %v %v", files, err)
	}
	if raw, err := os.ReadFile(filepath.Join(made.keyDir, backupKeyName)); err != nil || !bytes.Equal(raw, made.key) {
		t.Fatalf("the key in use is not the one stored: %v", err)
	}
	c, err := made.connect(t.Context(), name)
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close(t.Context())
	for _, step := range []struct {
		sql  string
		lost bool
	}{{"CREATE TABLE backup_history(digest text)", false}, {"INSERT INTO backup_history VALUES('synthetic')", true}} {
		if _, err = c.Exec(t.Context(), step.sql); err != nil {
			t.Fatal(err)
		}
		if b := start(); b.keyMissing != step.lost {
			t.Fatalf("after %s: key missing %v, want %v", step.sql, b.keyMissing, step.lost)
		}
	}
	// An update waits for the key, as the worker backs the database up before
	// it. One the operator has covered with a backup made outside it does not.
	if _, err = c.Exec(t.Context(), "CREATE TABLE migrations AS SELECT 66 AS version"); err != nil {
		t.Fatal(err)
	}
	waiting := &backupWorker{db: cfg, service: t.Context(), storageDir: t.TempDir(), keyDir: t.TempDir(), keyMissing: true}
	if err = waiting.backupBeforeMigration(); !errors.Is(err, errBackupKeyMissing) {
		t.Fatalf("an update without a key and without a backup: %v", err)
	}
	steps, err := migrations.ReadDir(".")
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("BONFIRE_EXTERNAL_BACKUP_SCHEMA", strconv.Itoa(len(steps)))
	if err = waiting.backupBeforeMigration(); err != nil || !waiting.premigrated {
		t.Fatalf("an update covered from outside waits for the key: %v", err)
	}
	// A database that does not answer decides nothing: the start fails and is repeated.
	gone := cfg.Copy()
	gone.Database = "bf_key_test_absent"
	b := &backupWorker{db: gone, storageDir: t.TempDir(), keyDir: t.TempDir()}
	if err := b.loadKey(t.Context()); err == nil {
		t.Fatal("a key was made although the database could not be asked")
	}
	if files, err := os.ReadDir(b.keyDir); err != nil || len(files) != 0 {
		t.Fatalf("the failed start left %v (%v)", files, err)
	}
}
