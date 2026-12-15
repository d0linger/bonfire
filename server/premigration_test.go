package main

import (
	"context"
	"strings"
	"testing"
	"time"
)

// The migration waits for the backup before it for as long as the job runs,
// with no deadline of its own: a wait taken up again finds the same job.
func TestMigrationWaitsForItsBackup(t *testing.T) {
	for _, tc := range []struct {
		outcome, message string
		proceeds         bool
	}{
		{"succeeded", "", true},
		{"failed", "The archive exceeds the storage limit.", false},
		// The archive is written; only older ones were not removed.
		{"failed", backupWrittenPruneFailed, true},
	} {
		b := &backupWorker{service: context.Background(), premigrationJob: "job-1"}
		b.state.Recent = []backupResult{{Job: "job-0", Outcome: "failed"}}
		done := make(chan error, 1)
		go func() { done <- b.awaitPremigration("job-1") }()
		select {
		case err := <-done:
			t.Fatalf("the wait ended before its job did: %v", err)
		case <-time.After(1500 * time.Millisecond):
		}
		b.mu.Lock()
		b.state.Recent = append([]backupResult{{Job: "job-1", Outcome: tc.outcome, Message: tc.message}}, b.state.Recent...)
		b.mu.Unlock()
		select {
		case err := <-done:
			if (err == nil) != tc.proceeds || b.premigrated != tc.proceeds || b.premigrationJob != "" {
				t.Errorf("%s %q: error %v, premigrated %v, job %q", tc.outcome, tc.message, err, b.premigrated, b.premigrationJob)
			}
		case <-time.After(5 * time.Second):
			t.Fatalf("%s: the wait did not see its job end", tc.outcome)
		}
	}
	// Only a stop of the service ends the wait otherwise.
	stopped, stop := context.WithCancel(context.Background())
	b := &backupWorker{service: stopped, premigrationJob: "job-2"}
	stop()
	if err := b.awaitPremigration("job-2"); err == nil || b.premigrated || b.premigrationJob != "job-2" {
		t.Fatalf("after a stop: error %v, premigrated %v, job %q", err, b.premigrated, b.premigrationJob)
	}
}

// The statement of an external backup covers the one schema it names.
func TestExternalBackupNamesItsSchema(t *testing.T) {
	get := alertSettings(map[string]string{"BONFIRE_EXTERNAL_BACKUP_SCHEMA": " 62 "})
	if !externalBackupFor(get, 62) {
		t.Error("the named schema is not covered")
	}
	if !externalBackupFor(alertSettings(map[string]string{"BONFIRE_EXTERNAL_BACKUP_SCHEMA": "062"}), 62) {
		t.Error("a leading zero is not read as the number")
	}
	if externalBackupFor(get, 63) || externalBackupFor(alertSettings(nil), 62) || externalBackupFor(alertSettings(nil), 0) {
		t.Error("another schema, or none named, is covered")
	}
	for _, raw := range []string{"latest", "0", "-1", "62.0"} {
		err := checkSettings(alertSettings(map[string]string{"BONFIRE_EXTERNAL_BACKUP_SCHEMA": raw}), true)
		if err == nil || !strings.Contains(err.Error(), "BONFIRE_EXTERNAL_BACKUP_SCHEMA") {
			t.Errorf("%q: %v", raw, err)
		}
	}
	if err := checkSettings(alertSettings(map[string]string{"BONFIRE_EXTERNAL_BACKUP_SCHEMA": "62"}), true); err != nil {
		t.Errorf("a schema number is refused: %v", err)
	}
}

// Sealing stops once the job's time is up.
func TestSealingEndsWithTheJob(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	err := sealBackup(contextReader{ctx, strings.NewReader("dump")}, &strings.Builder{}, make([]byte, 32), backupManifest{})
	if err == nil {
		t.Fatal("a sealing past the job's end went on")
	}
}
