package main

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

// statusSequence answers each status request with the next worker state.
type statusSequence struct {
	states []map[string]any
	seen   int
}

func (s *statusSequence) RoundTrip(r *http.Request) (*http.Response, error) {
	state := s.states[min(s.seen, len(s.states)-1)]
	s.seen++
	raw, err := json.Marshal(state)
	if err != nil {
		return nil, err
	}
	if r.Header.Get("X-Bonfire-Actor") != operatorActor {
		return &http.Response{StatusCode: http.StatusForbidden, Body: io.NopCloser(strings.NewReader("no actor"))}, nil
	}
	return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(bytes.NewReader(raw))}, nil
}

func TestOperatorRestoreWaitsForItsOwnResult(t *testing.T) {
	started := time.Now().UTC()
	earlier := backupResult{Action: "restore", At: started.Add(-time.Hour), Outcome: "ok", Message: "an earlier restore"}
	result := func(outcome, message string) backupResult {
		return backupResult{Action: "restore", At: started.Add(time.Second), Outcome: outcome, Message: message}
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
		// A later restore by someone else does not stand in for this one.
		{"its own result, not a later one", []map[string]any{
			{"active": false, "recent": []backupResult{
				{Action: "restore", At: started.Add(time.Minute), Outcome: "ok", Message: "later"},
				result("failed", "this one"),
			}},
		}, true, 1},
		// A scheduled backup that starts right after the restore does not hide its result.
		{"its result while another job runs", []map[string]any{
			{"active": true, "recent": []backupResult{result("ok", "Restore complete."), earlier}},
		}, false, 1},
		{"failure is reported", []map[string]any{
			{"active": false, "recent": []backupResult{result("failed", "pg_restore failed")}},
		}, true, 1},
		{"a live restore with pending bookkeeping is not success", []map[string]any{
			{"active": false, "recent": []backupResult{result("warning", "pending")}},
		}, true, 1},
		{"no result in time", []map[string]any{
			{"active": true, "recent": []backupResult{}},
		}, true, 0},
	} {
		sequence := &statusSequence{states: tc.states}
		err := waitForOperatorRestore(sequence, started, time.Millisecond, 50*time.Millisecond)
		if (err != nil) != tc.fails {
			t.Errorf("%s: %v", tc.label, err)
		}
		if tc.polls > 0 && sequence.seen != tc.polls {
			t.Errorf("%s: %d status requests, want %d", tc.label, sequence.seen, tc.polls)
		}
	}
}
