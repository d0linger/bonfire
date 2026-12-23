package main

import (
	"context"
	"errors"
	"os/exec"
	"strings"
	"testing"
)

// The database that is live decides how a restore ended, not the answer to the
// commit, which a lost connection can swallow.
func TestSwitchedDatabaseDecidesTheRestore(t *testing.T) {
	lost := errors.New("connection lost")
	for _, tc := range []struct {
		label                    string
		result                   error
		live, committing         bool
		settled                  error
		ok, unconfirmed, pending bool
	}{
		{label: "committed and settled", live: true, committing: true, ok: true},
		{label: "the commit's answer was lost, the switch was made", result: lost, live: true, committing: true, ok: true},
		{label: "live with bookkeeping left", live: true, committing: true, settled: errRestoredPending, pending: true},
		{label: "committed, then no connection to look", committing: true, settled: lost, unconfirmed: true},
		{label: "neither the commit nor the look was answered", result: lost, committing: true, settled: lost, unconfirmed: true},
		{label: "the commit failed", result: lost, committing: true},
		{label: "the commit failed and its journal stays", result: lost, committing: true, settled: errors.Join(errNotSwitched, lost)},
		{label: "refused before the switch", result: lost, settled: lost},
	} {
		err := switchResult(tc.result, tc.live, tc.committing, tc.settled)
		if (err == nil) != tc.ok || errors.Is(err, errRestoreUnconfirmed) != tc.unconfirmed || errors.Is(err, errRestoredPending) != tc.pending {
			t.Errorf("%s: %v", tc.label, err)
		}
		if err == nil {
			continue
		}
		outcome, _ := unfinishedJob(err, false)
		if want := map[bool]string{true: "warning", false: "failed"}[tc.unconfirmed || tc.pending]; outcome != want {
			t.Errorf("%s: reported as %s, want %s", tc.label, outcome, want)
		}
	}
}

func TestWrittenArchiveIsNoFailedBackup(t *testing.T) {
	denied := errors.New("remove /backups/private-name: permission denied")
	if outcome, message := unfinishedJob(denied, true); outcome != "warning" || !strings.Contains(message, "was written") {
		t.Errorf("written archive: %s %q", outcome, message)
	}
	if outcome, message := unfinishedJob(denied, false); outcome != "failed" || strings.Contains(message, "private-name") {
		t.Errorf("no archive: %s %q", outcome, message)
	}
}

// The log says how the renderer ended, never what it printed.
func TestRenderFailureNamesTheEndOnly(t *testing.T) {
	ended := exec.Command("go", "tool", "a private donor")
	_, err := ended.Output()
	var exit *exec.ExitError
	if !errors.As(err, &exit) || len(exit.Stderr) == 0 {
		t.Fatalf("the sample did not fail with a message: %v", err)
	}
	if got := renderFailure(t.Context(), err); !strings.HasPrefix(got, "exit status") || strings.Contains(got, "donor") {
		t.Errorf("exit: %q", got)
	}
	if got := renderFailure(t.Context(), exec.ErrNotFound); got != "it could not be started" {
		t.Errorf("not started: %q", got)
	}
	late, cancel := context.WithTimeout(t.Context(), 0)
	defer cancel()
	<-late.Done()
	if got := renderFailure(late, err); got != "it did not answer in time" {
		t.Errorf("late: %q", got)
	}
	gone, leave := context.WithCancel(t.Context())
	leave()
	if got := renderFailure(gone, err); got != "the request ended first" {
		t.Errorf("gone: %q", got)
	}
}

// An archive is compared by the checksum of every table where it has one, and
// by that of the tables earlier releases name where it has not.
func TestManifestDescribesRestoredState(t *testing.T) {
	state := backupManifest{Installation: "i", Years: 1, Workspaces: 2, Entries: 3, Originals: 4, DataHash: "named", AllHash: "all"}
	with := func(change func(m *backupManifest)) backupManifest {
		m := state
		m.Created = "2026-01-01T00:00:00Z"
		change(&m)
		return m
	}
	for name, tc := range map[string]struct {
		archive backupManifest
		want    bool
	}{
		"same":                          {with(func(*backupManifest) {}), true},
		"tables named differently":      {with(func(m *backupManifest) { m.DataHash = "other" }), true},
		"another table changed":         {with(func(m *backupManifest) { m.AllHash = "other" }), false},
		"earlier archive":               {with(func(m *backupManifest) { m.AllHash = "" }), true},
		"earlier archive, data changed": {with(func(m *backupManifest) { m.AllHash, m.DataHash = "", "other" }), false},
		"another count":                 {with(func(m *backupManifest) { m.Originals++ }), false},
		"another installation":          {with(func(m *backupManifest) { m.Installation = "j" }), false},
	} {
		if got := tc.archive.describes(state); got != tc.want {
			t.Errorf("%s: %t, want %t", name, got, tc.want)
		}
	}
}
