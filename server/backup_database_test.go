package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
)

func (f *transactionFixture) checkBackupDB() {
	t := f.t
	t.Helper()
	ctx := t.Context()
	cfg := f.owner.Config().ConnConfig.Copy()
	cfg.Tracer = interruptionKey{}
	open := func() *pgx.Conn {
		conn, err := pgx.ConnectConfig(ctx, cfg)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			if err := conn.Close(context.Background()); err != nil {
				t.Errorf("close fixture connection: %v", err)
			}
		})
		return conn
	}
	frozen, candidate := open(), open()
	exec := func(c *pgx.Conn, sql string) {
		t.Helper()
		if _, err := c.Exec(ctx, sql); err != nil {
			t.Fatal(err)
		}
	}

	// Independent session-local tables model the old and restored databases
	// without changing identities, sequence floors or originals in the ledger.
	const numberSchema = "CREATE TEMP SEQUENCE number_blocks; CREATE TEMP TABLE devices(id uuid PRIMARY KEY, online_actor bool, online_number_floor bigint); CREATE TEMP TABLE originals(device uuid, number bigint)"
	exec(frozen, numberSchema)
	exec(candidate, numberSchema)
	exec(frozen, "SELECT setval('number_blocks',33); INSERT INTO devices VALUES ('00000000-0000-4000-8000-000000000001',true,18),('00000000-0000-4000-8000-000000000002',true,20),('00000000-0000-4000-8000-000000000003',false,99); INSERT INTO originals VALUES ('00000000-0000-4000-8000-000000000001',27)")
	const resetCandidate = "SELECT setval('number_blocks',41); TRUNCATE devices; INSERT INTO devices VALUES ('00000000-0000-4000-8000-000000000001',true,3),('00000000-0000-4000-8000-000000000002',true,22),('00000000-0000-4000-8000-000000000003',false,5)"
	floors := func() string {
		var s string
		if err := candidate.QueryRow(ctx, "SELECT string_agg(online_number_floor::text,',' ORDER BY id) FROM devices").Scan(&s); err != nil {
			t.Fatal(err)
		}
		return s
	}
	for boundary := 1; boundary <= 6; boundary++ {
		exec(candidate, resetCandidate)
		plan := &interruptedQuery{at: boundary}
		err := retainIssuedNumbers(context.WithValue(ctx, interruptionKey{}, plan), frozen, candidate)
		if plan.interrupted && err == nil {
			t.Fatalf("partial transfer of numbering floors reported success at statement %d", boundary)
		}
		if err != nil && !plan.interrupted {
			t.Fatal(err)
		}
		if err = retainIssuedNumbers(ctx, frozen, candidate); err != nil {
			t.Fatal(err)
		}
		if s := floors(); s != "28,22,5" {
			t.Fatalf("numbering floors after retry: %s", s)
		}
		var block int
		if err = candidate.QueryRow(ctx, "SELECT last_value FROM number_blocks").Scan(&block); err != nil || block != 41 {
			t.Fatalf("reserved block moved backwards: %d, %v", block, err)
		}
		if !plan.interrupted {
			break
		}
	}

	t.Run("manifest binds cents and original bytes", func(t *testing.T) {
		tx, err := f.owner.Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		defer tx.Rollback(ctx)
		sql := "CREATE TEMP TABLE backup_installation(installation text); INSERT INTO backup_installation VALUES ('test-installation'); CREATE TEMP TABLE fiscal_years(id int); INSERT INTO fiscal_years VALUES (1); CREATE TEMP TABLE events(id int); INSERT INTO events VALUES (2); CREATE TEMP TABLE event_records(id int); INSERT INTO event_records VALUES (2); CREATE TEMP TABLE entries(id int, cents bigint); INSERT INTO entries VALUES (3,1000),(4,500); CREATE TEMP TABLE entry_removals(id int); CREATE TEMP TABLE originals(blob bytea); INSERT INTO originals VALUES ('document')"
		if _, err = tx.Exec(ctx, sql); err != nil {
			t.Fatal(err)
		}
		read := func() backupManifest {
			t.Helper()
			m, err := stateManifest(ctx, tx, 33)
			if err != nil {
				t.Fatal(err)
			}
			if m.Installation != "test-installation" || m.Years != 1 || m.Workspaces != 1 || m.Entries != 2 || m.Originals != 1 {
				t.Fatalf("wrong counts: %+v", m)
			}
			return m
		}
		start := read()
		if _, err = tx.Exec(ctx, "UPDATE entries SET cents=CASE WHEN id=3 THEN 900 ELSE 600 END"); err != nil {
			t.Fatal(err)
		}
		adjusted := read()
		if adjusted.DataHash == start.DataHash {
			t.Fatal("offsetting changes to individual amounts preserved hash")
		}
		if _, err = tx.Exec(ctx, "UPDATE originals SET blob='revised'"); err != nil {
			t.Fatal(err)
		}
		if read().DataHash == adjusted.DataHash {
			t.Fatal("replaced original preserved hash")
		}
	})

	t.Run("manifest binds the sign-in pictures and the session policy from their schemas on", func(t *testing.T) {
		// A repeatable read keeps every other table still. Temporary tables
		// stand in for the three, without the audit trigger whose journal rows
		// would change the hash on their own.
		tx, err := f.owner.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead})
		if err != nil {
			t.Fatal(err)
		}
		defer tx.Rollback(ctx)
		sql := `CREATE TEMP TABLE sign_in_picture_files(digest bytea, picture bytea); INSERT INTO sign_in_picture_files VALUES ('\x01','first');
CREATE TEMP TABLE sign_in_pictures(theme text, choice text); INSERT INTO sign_in_pictures VALUES ('light','linie');
CREATE TEMP TABLE session_policy(scope text, minutes int); INSERT INTO session_policy VALUES ('installation',30)`
		if _, err = tx.Exec(ctx, sql); err != nil {
			t.Fatal(err)
		}
		hash := func(schema int) string {
			t.Helper()
			m, err := stateManifest(ctx, tx, schema)
			if err != nil {
				t.Fatal(err)
			}
			return m.DataHash
		}
		for _, c := range []struct {
			table, change string
			since         int
		}{
			{"sign_in_pictures", "UPDATE sign_in_pictures SET choice='flaechig'", 57},
			{"sign_in_picture_files", "UPDATE sign_in_picture_files SET picture='second'", 57},
			{"session_policy", "UPDATE session_policy SET minutes=60", 58},
		} {
			before, earlier := hash(c.since), hash(c.since-1)
			if _, err = tx.Exec(ctx, c.change); err != nil {
				t.Fatal(err)
			}
			if hash(c.since) == before {
				t.Fatalf("%s: a change preserved the hash under schema %d", c.table, c.since)
			}
			if hash(c.since-1) != earlier {
				t.Fatalf("%s: counted under schema %d, before the table existed", c.table, c.since-1)
			}
		}
	})

	t.Run("manifest binds every table beside the ones earlier releases name", func(t *testing.T) {
		tx, err := f.owner.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead})
		if err != nil {
			t.Fatal(err)
		}
		defer tx.Rollback(ctx)
		// Without the audit trigger, whose journal rows would change the hash.
		if _, err = tx.Exec(ctx, "ALTER TABLE contact_merges DISABLE TRIGGER USER; CREATE TABLE later_records(id int)"); err != nil {
			t.Fatal(err)
		}
		read := func() backupManifest {
			t.Helper()
			m, err := stateManifest(ctx, tx, 66)
			if err != nil {
				t.Fatal(err)
			}
			return m
		}
		for _, change := range []string{
			"INSERT INTO contact_merges(duplicate,kept) VALUES('contact:a','contact:b')",
			"INSERT INTO later_records VALUES(1)",
		} {
			before := read()
			if _, err = tx.Exec(ctx, change); err != nil {
				t.Fatal(err)
			}
			after := read()
			if after.AllHash == before.AllHash || before.describes(after) {
				t.Fatalf("preserved the hash: %s", change)
			}
			// The release before this one reads the archive by this checksum alone.
			if after.DataHash != before.DataHash {
				t.Fatalf("changed the hash earlier releases compute: %s", change)
			}
		}
	})

	t.Run("failed restore probe retains original archive and last successful verification", func(t *testing.T) {
		last := time.Now().UTC().Add(-time.Hour)
		w := backupWorker{db: cfg, service: ctx, storageDir: t.TempDir(), key: make([]byte, 32), state: backupState{
			Schedules: map[string]backupSchedule{}, Last: map[string]backupHealth{"probe": {LastSuccess: &last}},
			Probe: &backupReceipt{Name: "previous probe", At: last},
		}}
		rand.Read(w.key)
		server := httptest.NewServer(http.HandlerFunc(w.upload))
		defer server.Close()
		var encoded bytes.Buffer
		if err := sealAll(bytes.NewBufferString("unreadable database dump"), &encoded, w.key, backupManifest{Installation: "test", DataHash: "test"}); err != nil {
			t.Fatal(err)
		}
		upload := func() string {
			t.Helper()
			res, err := server.Client().Post(server.URL, "application/octet-stream", bytes.NewReader(encoded.Bytes()))
			if err != nil {
				t.Fatal(err)
			}
			defer res.Body.Close()
			var result struct{ Name string }
			if res.StatusCode != 200 || json.NewDecoder(res.Body).Decode(&result) != nil || !backupName.MatchString(result.Name) {
				t.Fatalf("upload failed: %d", res.StatusCode)
			}
			return result.Name
		}
		first, second := upload(), upload()
		if first == second {
			t.Fatal("uploads reused a name")
		}
		if _, err := os.Stat(filepath.Join(w.storageDir, "uploads", first)); !os.IsNotExist(err) {
			t.Fatalf("superseded candidate survived: %v", err)
		}
		before := f.value("SELECT count(*)::text FROM pg_database WHERE datname LIKE 'bf_probe_%'")
		job, err := w.startIfDue(backupCommand{Action: "probe", Target: "upload", Name: second}, "leitung", "")
		if err != nil {
			t.Fatal(err)
		}
		w.jobs.Wait()
		// The result carries the identifier the worker issued when it accepted the job.
		if w.active || w.state.Probe != nil || len(w.state.Recent) != 1 || job == "" || w.state.Recent[0].Job != job || w.state.Recent[0].Outcome != "failed" || !w.state.Last["probe"].LastSuccess.Equal(last) {
			t.Fatalf("bad state after failed recovery: %+v", w.state)
		}
		after := f.value("SELECT count(*)::text FROM pg_database WHERE datname LIKE 'bf_probe_%'")
		if before != after {
			t.Fatalf("a failed probe leaked a database: %s -> %s", before, after)
		}
		raw, err := os.ReadFile(filepath.Join(w.storageDir, "uploads", second))
		if err != nil || !bytes.Equal(raw, encoded.Bytes()) {
			t.Fatal("failed restore changed the saved candidate", err)
		}
	})

	t.Run("backup actions require a personal administrator session", func(t *testing.T) {
		t.Setenv("BONFIRE_BACKUP_SOCKET", filepath.Join(t.TempDir(), "unavailable.sock"))
		for _, tc := range []struct {
			label, body, cookie string
			status              int
		}{
			{"missing session", "{}", "", 401},
			{"unknown session", "{}", "unknown", 401},
			{"malformed command", "{", f.cookie, 400},
			{"missing confirmation", `{"action":"promote","password":"test"}`, f.cookie, 422},
			{"missing password", `{"action":"promote","confirmation":"RESTORE"}`, f.cookie, 422},
			{"operator restore from a browser", `{"action":"restore","target":"local","name":"bonfire-20260101T000000Z-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.dump.enc","confirmation":"RESTORE"}`, f.cookie, 403},
			{"unavailable worker", `{"action":"backup","target":"local"}`, f.cookie, 503},
		} {
			r := httptest.NewRequest("POST", "/api/admin/backup", strings.NewReader(tc.body))
			if tc.cookie != "" {
				r.AddCookie(&http.Cookie{Name: "bonfire_session", Value: tc.cookie})
			}
			out := httptest.NewRecorder()
			f.app.proxyBackup(out, r)
			if out.Code != tc.status || out.Header().Get("Cache-Control") != "no-store" {
				t.Errorf("%s returned %d, cache %q", tc.label, out.Code, out.Header().Get("Cache-Control"))
			}
		}
	})

	t.Run("recovery identifies a completed swap and retries its audit", func(t *testing.T) {
		// Only this newly created database is eligible for ALTER DATABASE here.
		name := "bf_recovery_test_" + strings.ReplaceAll(uuid(), "-", "")
		if _, err := frozen.Exec(ctx, "CREATE DATABASE "+dbIdent(name)); err != nil {
			t.Fatal(err)
		}
		defer func() {
			if _, err := frozen.Exec(ctx, "DROP DATABASE "+dbIdent(name)+" WITH (FORCE)"); err != nil {
				t.Errorf("remove test database: %v", err)
			}
		}()
		databaseConfig := cfg.Copy()
		databaseConfig.Database = name
		w := backupWorker{db: databaseConfig, storageDir: t.TempDir()}
		path := filepath.Join(w.storageDir, ".swap.json")
		var oid uint32
		if err := frozen.QueryRow(ctx, "SELECT oid FROM pg_database WHERE datname=$1", name).Scan(&oid); err != nil {
			t.Fatal(err)
		}
		writeJournal := func(j swapJournal) {
			t.Helper()
			body, err := json.Marshal(j)
			if err != nil {
				t.Fatal(err)
			}
			if err = os.WriteFile(path, body, 0600); err != nil {
				t.Fatal(err)
			}
		}
		writeJournal(swapJournal{Original: 1, Staged: 2, User: "exercise", FallbackDB: "old_test"})
		if err := w.recoverSwap(ctx, frozen); err == nil {
			t.Fatal("unrelated database identity accepted")
		}
		if _, err := os.Stat(path); err != nil {
			t.Fatalf("uncertain journal lost: %v", err)
		}
		// Effective schedule receipts become pending only for a swap that went live.
		receipt := scheduleChange{uuid(), "service/operator", "local", backupNow(),
			scheduleChanges(backupSchedule{}, backupSchedule{Cron: "0 3 * * *", Days: 14})}
		writeJournal(swapJournal{Original: oid, Staged: oid + 1, User: "exercise", FallbackDB: "old_test", Effective: []scheduleChange{receipt}})
		if err := w.recoverSwap(ctx, frozen); err != nil || len(w.state.PendingEffective) != 0 {
			t.Fatalf("an aborted swap journaled its schedule receipts: %v", err)
		}
		// With the original database live nothing was switched, also while its
		// journal cannot be finished.
		writeJournal(swapJournal{Original: oid, Staged: oid + 1, User: "exercise", FallbackDB: "old_test"})
		if _, err := frozen.Exec(ctx, "SET ROLE pg_monitor"); err != nil {
			t.Fatal(err)
		}
		_, live, stuck := w.settleSwap(ctx, frozen)
		if _, err := frozen.Exec(ctx, "RESET ROLE"); err != nil {
			t.Fatal(err)
		}
		if live || !errors.Is(stuck, errNotSwitched) {
			t.Fatalf("the original database stayed live: %v %v", live, stuck)
		}
		j := swapJournal{Staged: oid, User: "exercise", FallbackDB: "old_test", Effective: []scheduleChange{receipt}}
		writeJournal(j)
		if err := w.recoverSwap(ctx, frozen); !errors.Is(err, errRestoredPending) {
			t.Fatalf("missing audit did not leave a pending committed swap: %v", err)
		}
		if len(w.state.PendingEffective) != 1 || w.state.PendingEffective[0].ID != receipt.ID {
			t.Fatal("a live swap whose restore receipt failed lost its schedule receipts")
		}
		// The receipt-actor checks below need no schedule receipts; with them,
		// or with a job for the history, a host that cannot confirm directory
		// syncs keeps every journal.
		j.Effective = nil
		if _, err := os.Stat(path); err != nil {
			t.Fatalf("failed audit lost its journal: %v", err)
		}
		dest, err := w.connect(ctx, name)
		if err != nil {
			t.Fatal(err)
		}
		defer dest.Close(ctx)
		if _, err = dest.Exec(ctx, "CREATE TABLE audit(username text,action text,subject text,entity_type text)"); err != nil {
			t.Fatal(err)
		}
		// It was over by a time on this server's clock.
		writeJournal(j)
		if settled, live, err := w.finishSwap(ctx, frozen); err != nil || !live || time.Since(settled.ended).Abs() > time.Minute {
			t.Fatalf("live %t by %v: %v", live, settled.ended, err)
		}
		// The receipt keeps the operational identity under each audit schema
		// a restored database can have: none (up to 037), the 038 trigger, and
		// the 041 namespaces. The schema pieces are the shipped migration SQL.
		raw, err := migrations.ReadFile("038.sql")
		if err != nil {
			t.Fatal(err)
		}
		from := strings.Index(string(raw), "CREATE FUNCTION audit_actor_id(")
		to := strings.Index(string(raw), "EXECUTE FUNCTION audit_normalize_identity();")
		if from < 0 || to < from {
			t.Fatal("migration 038 no longer defines the audit normalization trigger")
		}
		normalize038 := string(raw[from:to]) + "EXECUTE FUNCTION audit_normalize_identity();"
		namespaces041, err := migrations.ReadFile("041.sql")
		if err != nil {
			t.Fatal(err)
		}
		for _, schema := range []struct {
			name, setup string
			journal     []string
			stored      string
		}{
			{"before 038", "", []string{"Operator", "service/operator"}, "Operator"},
			{"038 trigger", normalize038, []string{"Operator", "service/operator"}, "Operator"},
			{"041 namespaces", string(namespaces041), []string{"Operator", "service/operator"}, "legacy/Operator"},
		} {
			if schema.setup != "" {
				if _, err = dest.Exec(ctx, schema.setup); err != nil {
					t.Fatalf("%s: %v", schema.name, err)
				}
			}
			for _, actor := range schema.journal {
				if _, err = dest.Exec(ctx, "DELETE FROM audit"); err != nil {
					t.Fatal(err)
				}
				j.User = actor
				for i := 0; i < 2; i++ {
					writeJournal(j)
					if err = w.recoverSwap(ctx, frozen); err != nil {
						t.Fatalf("%s, %s: %v", schema.name, actor, err)
					}
					if _, err = os.Stat(path); !os.IsNotExist(err) {
						t.Fatalf("completed journal still present: %v", err)
					}
				}
				want := schema.stored
				if actor == "service/operator" && schema.name == "041 namespaces" {
					want = "service/operator"
				}
				var stored string
				var audits int
				if err = dest.QueryRow(ctx, "SELECT min(username),count(*) FROM audit WHERE subject='old_test'").Scan(&stored, &audits); err != nil || audits != 1 || stored != want {
					t.Fatalf("%s, journal %s: receipt %q x%d, want %q once (%v)", schema.name, actor, stored, audits, want, err)
				}
			}
		}
		// A running worker finishes a pending journal on its next tick. A
		// host that cannot confirm directory syncs keeps the journal.
		if _, err = frozen.Exec(ctx, "SELECT pg_advisory_unlock_all()"); err != nil {
			t.Fatal(err)
		}
		w.service, w.state.PendingEffective = ctx, nil
		unconfirmed := errors.Is(w.persist(), errBackupStatePublished)
		j.Effective = []scheduleChange{receipt}
		writeJournal(j)
		w.retryPendingSwap()
		if w.active {
			t.Fatal("the recovery kept its job reservation")
		}
		_, statErr := os.Stat(path)
		if len(w.state.PendingEffective) != 1 || unconfirmed == os.IsNotExist(statErr) {
			t.Fatalf("a tick did not finish the pending journal: %d receipts, %v", len(w.state.PendingEffective), statErr)
		}
		// The history says how each restore ended: in the line of one whose
		// job ended with a note or as failed, and also for one whose worker
		// stopped before it could write a line. Only news is an alert.
		var alerts atomic.Int32
		phone := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { alerts.Add(1) }))
		defer phone.Close()
		w.alert = &backupAlert{url: phone.URL, format: "ntfy", client: phone.Client()}
		if _, err = frozen.Exec(ctx, "SELECT pg_advisory_unlock_all()"); err != nil {
			t.Fatal(err)
		}
		job := func(id, outcome string) backupResult {
			return backupResult{Job: id, Action: "promote", Target: "local", At: backupNow(), Outcome: outcome, Actor: "Synthetic admin"}
		}
		for _, tc := range []struct {
			label, outcome, message string
			journal                 swapJournal
			// alerts by what the restore's own job wrote before.
			alerts map[string]int32
		}{
			{"switched", "ok", restoreComplete, swapJournal{Staged: oid}, map[string]int32{"warning": 0, "": 0}},
			{"not switched", "failed", restoreNotSwitched, swapJournal{Original: oid, Staged: oid + 1}, map[string]int32{"warning": 1, "failed": 0, "": 1}},
		} {
			for before, news := range tc.alerts {
				tested, later := &backupReceipt{Name: "synthetic"}, backupResult{Job: "LATER", Action: "test", Outcome: "failed"}
				w.state.Recent, w.state.Probe = []backupResult{later}, tested
				if before != "" {
					w.state.Recent = append(w.state.Recent, job("NOTED", before))
				}
				alerts.Store(0)
				tc.journal.User, tc.journal.FallbackDB, tc.journal.Job = "Synthetic admin", "old_test", job("NOTED", "ok")
				if _, err = dest.Exec(ctx, "DELETE FROM audit"); err != nil {
					t.Fatal(err)
				}
				writeJournal(tc.journal)
				w.retryPendingSwap()
				if unconfirmed {
					if _, err = os.Stat(path); err != nil {
						t.Fatalf("%s: a result that is not safely saved lost its journal: %v", tc.label, err)
					}
					continue
				}
				at := 0
				if before != "" {
					at = 1
				}
				if len(w.state.Recent) != 2 || w.state.Recent[1-at] != later {
					t.Fatalf("%s: the history became %+v", tc.label, w.state.Recent)
				}
				if got := w.state.Recent[at]; got.Job != "NOTED" || got.Outcome != tc.outcome || got.Message != tc.message {
					t.Fatalf("%s: the restore ended as %+v", tc.label, got)
				}
				// The tested file was taken over, or it still is the one to take over.
				if (w.state.Probe == nil) != (tc.outcome == "ok") {
					t.Fatalf("%s: the test receipt is %v", tc.label, w.state.Probe)
				}
				w.jobs.Wait()
				if got := alerts.Load(); got != news {
					t.Fatalf("%s after %q: %d alerts, want %d", tc.label, before, got, news)
				}
				var told int
				if err = dest.QueryRow(ctx, "SELECT count(*) FROM audit WHERE action=$1", "Backup · promote "+tc.outcome).Scan(&told); err != nil || told != 1 {
					t.Fatalf("%s: %d audit entries (%v)", tc.label, told, err)
				}
				if _, err = os.Stat(path); !os.IsNotExist(err) {
					t.Fatalf("%s: the journal is still there: %v", tc.label, err)
				}
			}
		}
	})

	t.Run("a restore notes whether its archive is another installation's", func(t *testing.T) {
		// Only this newly created database is eligible for what a restore changes before the switch.
		stage := "bf_moved_test_" + strings.ReplaceAll(uuid(), "-", "")
		if _, err := frozen.Exec(ctx, "CREATE DATABASE "+dbIdent(stage)); err != nil {
			t.Fatal(err)
		}
		defer func() {
			if _, err := frozen.Exec(ctx, "DROP DATABASE "+dbIdent(stage)+" WITH (FORCE)"); err != nil {
				t.Errorf("remove test database: %v", err)
			}
		}()
		w := backupWorker{db: cfg, storageDir: t.TempDir()}
		dest, err := w.connect(ctx, stage)
		if err != nil {
			t.Fatal(err)
		}
		_, err = dest.Exec(ctx, `CREATE TABLE receipt_requests(); CREATE TABLE sessions(); CREATE TABLE password_changes(); CREATE TABLE login_challenges();
			CREATE TABLE mfa_enrollments(); CREATE TABLE passkey_challenges(); CREATE TABLE devices(secret bytea,online_actor boolean)`)
		if err = errors.Join(err, dest.Close(ctx)); err != nil {
			t.Fatal(err)
		}
		// Without the right to switch the databases it stops once its journal is there.
		if _, err = frozen.Exec(ctx, "SET ROLE pg_monitor"); err != nil {
			t.Fatal(err)
		}
		defer frozen.Exec(ctx, "RESET ROLE; SELECT pg_advisory_unlock_all()")
		other := uuid()
		for installation, moved := range map[string]string{f.value("SELECT installation::text FROM backup_installation"): "", other: other} {
			if err = w.promote(ctx, frozen, &stagedArchive{db: stage, manifest: backupManifest{Installation: installation}}, backupResult{Action: "restore", Actor: "test"}); err == nil {
				t.Fatal("switched without the right to")
			}
			path := filepath.Join(w.storageDir, ".swap.json")
			raw, err := os.ReadFile(path)
			var j swapJournal
			if err = errors.Join(err, json.Unmarshal(raw, &j)); err != nil || j.Staged == 0 || j.Moved != moved {
				t.Errorf("from another installation %q: %+v, %v", moved, j, err)
			}
			if err = os.Remove(path); err != nil {
				t.Fatal(err)
			}
		}
	})

	unselected := func(m backupManifest) *stagedArchive {
		return &stagedArchive{db: "unselected_restore_candidate", manifest: m}
	}
	// An unresolved journal of an earlier promotion is never replaced.
	pending := backupWorker{db: cfg, storageDir: t.TempDir()}
	journal := filepath.Join(pending.storageDir, ".swap.json")
	if err := os.WriteFile(journal, []byte(`{"Original":1,"Staged":2,"User":"exercise","FallbackDB":"old_test"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	// It is refused as blocked, never reported as the requested restore being live.
	if err := pending.promote(ctx, frozen, unselected(backupManifest{}), backupResult{Action: "promote", Actor: "test"}); !errors.Is(err, errEarlierRestorePending) ||
		errors.Is(err, errRestoredPending) || safeBackupError(err) != errEarlierRestorePending.Error() {
		t.Fatalf("a promotion over an unresolved journal was not refused as blocked: %v", err)
	}
	if raw, err := os.ReadFile(journal); err != nil || !strings.Contains(string(raw), `"Staged":2`) {
		t.Fatalf("the unresolved journal was replaced: %v", err)
	}

	b := backupWorker{db: cfg}
	for _, manifest := range []backupManifest{{}, {Installation: "unrelated installation"}} {
		// A nonexistent candidate must never even be opened for a different installation.
		err := b.promote(ctx, frozen, unselected(manifest), backupResult{Action: "promote", Actor: "test"})
		if err == nil || !strings.Contains(err.Error(), "installation") {
			t.Fatalf("foreign or legacy backup reached promotion: %v", err)
		}
	}
	// An operator's restore from the host admits another installation's
	// archive, but never one without an installation in its manifest. The
	// candidate does not exist, so the admitted call stops at the next step.
	if err := b.promote(ctx, frozen, unselected(backupManifest{}), backupResult{Action: "restore", Actor: "test"}); err == nil || !strings.Contains(err.Error(), "installation") {
		t.Fatalf("a legacy backup reached an operator restore: %v", err)
	}
	if err := b.promote(ctx, frozen, unselected(backupManifest{Installation: "unrelated installation"}), backupResult{Action: "restore", Actor: "test"}); err == nil || strings.Contains(err.Error(), "installation") {
		t.Fatalf("an operator restore refused another installation's archive: %v", err)
	}
}
