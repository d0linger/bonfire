package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
)

// statusSequence answers each status request with the next worker state.
type statusSequence struct {
	states []map[string]any
	seen   int
}

func (s *statusSequence) RoundTrip(r *http.Request) (*http.Response, error) {
	state := s.states[min(s.seen, len(s.states)-1)]
	s.seen++
	if state == nil {
		return nil, errors.New("connection reset")
	}
	raw, err := json.Marshal(state)
	if err != nil {
		return nil, err
	}
	if r.Header.Get("X-Bonfire-Actor") != operatorActor {
		return &http.Response{StatusCode: http.StatusForbidden, Body: io.NopCloser(strings.NewReader("no actor"))}, nil
	}
	// Waiting for a restore reads the job history without the archive list.
	if r.URL.Path != "/" || r.URL.RawQuery != "files=none" {
		return &http.Response{StatusCode: http.StatusBadRequest, Body: io.NopCloser(strings.NewReader("archive list requested"))}, nil
	}
	return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(bytes.NewReader(raw))}, nil
}

func TestOperatorRestoreWaitsForItsOwnResult(t *testing.T) {
	const job = "THISJOB"
	now := time.Now().UTC()
	earlier := backupResult{Job: "EARLIER", Action: "restore", At: now.Add(-time.Hour), Outcome: "ok", Message: "an earlier restore"}
	result := func(outcome, message string) backupResult {
		return backupResult{Job: job, Action: "restore", At: now, Outcome: outcome, Message: message}
	}
	for _, tc := range []struct {
		label  string
		states []map[string]any
		fails  bool
		polls  int
	}{
		// An earlier restore in the history is not this one's result.
		{"success after the job ran", []map[string]any{
			{"active": false, "recent": []backupResult{earlier}},
			{"active": true, "recent": []backupResult{earlier}},
			{"active": false, "recent": []backupResult{result("ok", "Restore complete."), earlier}},
		}, false, 3},
		// Another restore that started after this command and finished first
		// does not stand in for this one.
		{"another restore that finished first", []map[string]any{
			{"active": true, "recent": []backupResult{
				{Job: "OTHER", Action: "restore", At: now.Add(time.Second), Outcome: "ok", Message: "someone else's"},
			}},
			{"active": false, "recent": []backupResult{
				result("failed", "this one"),
				{Job: "OTHER", Action: "restore", At: now.Add(time.Second), Outcome: "ok", Message: "someone else's"},
			}},
		}, true, 2},
		// A scheduled backup that starts right after the restore does not hide its result.
		{"its result while another job runs", []map[string]any{
			{"active": true, "running": "LATER", "recent": []backupResult{result("ok", "Restore complete."), earlier}},
		}, false, 1},
		// What the history holds of this restore while it runs is not final.
		{"its line before it has ended", []map[string]any{
			{"active": true, "running": job, "recent": []backupResult{result("failed", "not switched"), earlier}},
			{"active": false, "recent": []backupResult{result("ok", "Restore complete."), earlier}},
		}, false, 2},
		// A newer job pushes the result down the list without hiding it.
		{"its result below a newer backup", []map[string]any{
			{"active": false, "recent": []backupResult{
				{Job: "LATER", Action: "backup", At: now.Add(time.Minute), Outcome: "ok"},
				result("ok", "Restore complete."),
			}},
		}, false, 1},
		{"failure is reported", []map[string]any{
			{"active": false, "recent": []backupResult{result("failed", "pg_restore failed")}},
		}, true, 1},
		{"a live restore with pending bookkeeping is not success", []map[string]any{
			{"active": false, "recent": []backupResult{result("warning", "pending")}},
		}, true, 1},
		{"no result in time", []map[string]any{
			{"active": true, "recent": []backupResult{earlier}},
		}, true, 0},
	} {
		sequence := &statusSequence{states: tc.states}
		// A paused test process must not run out of time before the answer that
		// settles the case. Only the timeout case gives up at its first unmatched answer.
		limit := time.Minute
		if tc.polls == 0 {
			limit = 0
		}
		err := waitForOperatorRestore(sequence, job, time.Millisecond, limit)
		if (err != nil) != tc.fails {
			t.Errorf("%s: %v", tc.label, err)
		}
		if tc.polls > 0 && sequence.seen != tc.polls {
			t.Errorf("%s: %d status requests, want %d", tc.label, sequence.seen, tc.polls)
		}
	}
}

// A restore goes on when one answer is lost; only a worker that stays silent,
// or that runs nothing and knows no result, ends the wait early.
func TestOperatorRestoreOutlivesALostAnswer(t *testing.T) {
	const job = "THISJOB"
	running := map[string]any{"active": true, "recent": []backupResult{}}
	idle := map[string]any{"active": false, "recent": []backupResult{}}
	done := map[string]any{"active": false, "recent": []backupResult{{Job: job, Action: "restore", Outcome: "ok", Message: "Restore complete."}}}
	lost := map[string]any(nil)
	for _, tc := range []struct {
		label  string
		states []map[string]any
		fails  bool
		polls  int
	}{
		{"one answer lost", []map[string]any{running, lost, done}, false, 3},
		{"silent from the start", []map[string]any{lost}, true, operatorRestoreMisses},
		{"restarted without a result", []map[string]any{running, idle}, true, operatorRestoreMisses + 1},
	} {
		sequence := &statusSequence{states: tc.states}
		err := waitForOperatorRestore(sequence, job, time.Microsecond, time.Minute)
		if (err != nil) != tc.fails || sequence.seen != tc.polls {
			t.Errorf("%s: %v after %d status requests, want %d", tc.label, err, sequence.seen, tc.polls)
		}
	}
}

func TestWorkerReadyReadsTheStatus(t *testing.T) {
	for _, tc := range []struct {
		status string
		ready  bool
	}{
		{`{"active":false,"ready":true}`, true},
		{`{"active":true,"ready":false}`, false},
		// A worker of an earlier version reports no readiness and does not migrate.
		{`{"active":false}`, false},
		{`not json`, false},
	} {
		if err := workerReady([]byte(tc.status)); (err == nil) != tc.ready {
			t.Errorf("%s: %v", tc.status, err)
		}
	}
}

// The health check reads one value: it answers while the archive directory
// cannot be read, where the full status fails.
func TestWorkerReadinessNeedsNoArchiveList(t *testing.T) {
	b := &backupWorker{storageDir: filepath.Join(t.TempDir(), "missing")}
	b.ready.Store(true)
	serve := func(handler http.HandlerFunc, target string) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		handler(w, httptest.NewRequest(http.MethodGet, target, nil))
		return w
	}
	if w := serve(b.status, "/"); w.Code != http.StatusServiceUnavailable {
		t.Fatalf("the full status read a missing archive directory: %d", w.Code)
	}
	if w := serve(b.readiness, "/ready"); w.Code != http.StatusOK || strings.TrimSpace(w.Body.String()) != `{"ready":true}` {
		t.Fatalf("readiness answered %d %q", w.Code, w.Body.String())
	}
	// A job that holds the worker's state does not make it look unwell.
	b.mu.Lock()
	if w := serve(b.readiness, "/ready"); workerReady(w.Body.Bytes()) != nil {
		t.Fatal("readiness failed beside a job")
	}
	b.mu.Unlock()
	if w := serve(b.status, "/?files=none"); w.Code != http.StatusOK || workerReady(w.Body.Bytes()) != nil {
		t.Fatalf("the status without archives answered %d %q", w.Code, w.Body.String())
	}
	b.ready.Store(false)
	if w := serve(b.readiness, "/ready"); workerReady(w.Body.Bytes()) == nil {
		t.Fatal("a worker that has not migrated reported ready")
	}
}

func TestMigrationLogErrorWithholdsPostgreSQLDetails(t *testing.T) {
	refused := fmt.Errorf("step: %w", &pgconn.PgError{Code: "23505", Message: "duplicate key", Detail: "Key (name)=(private value) already exists."})
	if got := migrationLogError(refused); got != "PostgreSQL refused a migration step (SQLSTATE 23505)." {
		t.Errorf("PostgreSQL error logged as %q", got)
	}
	if got := migrationLogError(&pgconn.ConnectError{}); got != "The maintenance database is unreachable." {
		t.Errorf("connection error logged as %q", got)
	}
	own := errors.New("BONFIRE_DB_PASSWORD must use printable ASCII characters only.")
	if got := migrationLogError(own); got != own.Error() {
		t.Errorf("own message logged as %q", got)
	}
}
