package main

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"testing"
	"time"
)

func TestBackupScheduleAuditChanges(t *testing.T) {
	initial := backupSchedule{Cron: "0 2 * * *", Days: 30, Since: time.Now().UTC()}
	b := backupWorker{storageDir: filepath.Join(t.TempDir(), "unavailable"), state: backupState{
		Schedules: map[string]backupSchedule{"local": initial},
	}}
	q := backupCommand{Action: "schedule", Target: "local", Cron: initial.Cron, Days: initial.Days}
	if err := b.setSchedule(t.Context(), q, "service/operator"); err != nil || b.state.Schedules["local"] != initial {
		t.Fatal("saving the same schedule should preserve its next-run basis and need no audit write", err)
	}
	q.Days = 14
	if err := b.setSchedule(t.Context(), q, "service/operator"); err == nil || b.state.PendingSchedule != nil || b.state.Schedules["local"] != initial {
		t.Fatal("failure before publication should leave both settings and audit unchanged", err)
	}
	next := backupSchedule{Cron: initial.Cron, Days: q.Days}
	want := map[string]map[string]any{"retention_days": {"old_value": 30, "new_value": 14}}
	if changes := scheduleChanges(initial, next); !reflect.DeepEqual(changes, want) {
		t.Fatalf("changed fields: %v", changes)
	}
	initial.Cron = "unrecognised private value in old operator settings"
	if got := scheduleChanges(initial, next)["cron"]["old_value"]; got != "***REDACTED***" {
		t.Error("invalid historic schedule text entered audit data")
	}
}

func TestRetentionChangePreservesOverdueSchedule(t *testing.T) {
	f := newTxFixture(t)
	start := backupNow().Add(-72 * time.Hour)
	b := backupWorker{db: f.owner.Config().ConnConfig.Copy(), storageDir: t.TempDir(), state: backupState{
		Schedules: map[string]backupSchedule{"local": {Cron: "@every 24h", Days: 30, Since: start}},
	}}
	// Retain the pending receipt on disk so we can also check its edit time.
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	edited := backupNow()
	q := backupCommand{Action: "schedule", Target: "local", Cron: "@every 24h", Days: 14}
	if err := b.setSchedule(ctx, q, operatorActor); err == nil {
		t.Fatal("expected interrupted audit delivery")
	}
	raw, err := os.ReadFile(filepath.Join(b.storageDir, "state.json"))
	if err != nil {
		t.Fatal(err)
	}
	var restored backupWorker
	if err := json.Unmarshal(raw, &restored.state); err != nil {
		t.Fatal(err)
	}
	s := restored.state.Schedules["local"]
	if s.Days != 14 || !s.Since.Equal(start) || !restored.health("local", edited).Due {
		t.Fatalf("retention edit changed an overdue schedule: %+v", s)
	}
	if receipt := restored.state.PendingSchedule; receipt == nil || receipt.At.Before(edited) {
		t.Fatal("audit receipt lost the time of the retention edit")
	}
}

func TestBackupScheduleAuditRecoversAfterRestart(t *testing.T) {
	f := newTxFixture(t)
	cfg := f.owner.Config().ConnConfig.Copy()
	initial := backupSchedule{Cron: "0 2 * * *", Days: 30, Since: time.Now().UTC()}
	dir := t.TempDir()
	b := backupWorker{db: cfg, storageDir: dir, service: t.Context(), state: backupState{
		Schedules: map[string]backupSchedule{"local": initial},
	}}
	// Interrupt the database leg of the operation after the settings file is published.
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	q := backupCommand{Action: "schedule", Target: "local", Cron: "0 4 * * *", Days: initial.Days}
	err := b.setSchedule(ctx, q, "service/operator")
	if err == nil || b.state.PendingSchedule == nil {
		t.Fatal("unconfirmed schedule lost its pending audit receipt", err)
	}
	durable, readErr := os.ReadFile(filepath.Join(dir, "state.json"))
	if readErr != nil {
		t.Fatal(readErr)
	}
	var restart backupState
	if err := json.Unmarshal(durable, &restart); err != nil || restart.PendingSchedule == nil ||
		restart.Schedules["local"].Cron != q.Cron || restart.PendingSchedule.Changes["cron"]["old_value"] != initial.Cron {
		t.Fatalf("incomplete journal after publication: %v", err)
	}
	if err := b.start(backupCommand{Action: "backup", Target: "local"}, "service/operator"); err == nil {
		t.Fatal("job started before audit confirmation")
	}
	request := restart.PendingSchedule.ID
	for i := 0; i < 2; i++ {
		// Replay the same pending journal twice, including after SQL has committed.
		if err := json.Unmarshal(durable, &b.state); err != nil {
			t.Fatal(err)
		}
		pending := b.state.PendingSchedule
		delivered := b.deliverScheduleAudit(t.Context())
		if errors.Is(delivered, errBackupStatePublished) {
			// Windows can expose the journal while declining to fsync a directory.
			// Delivery must then keep this receipt pending; replay its SQL directly.
			if b.state.PendingSchedule == nil || b.state.PendingSchedule.ID != pending.ID {
				t.Fatal("unconfirmed delivery dropped its pending receipt")
			}
			if err := b.writeScheduleAudit(t.Context(), pending); err != nil {
				t.Fatal(err)
			}
			err = delivered
			continue
		}
		if delivered != nil {
			t.Fatal(delivered)
		}
		if b.state.PendingSchedule != nil {
			t.Fatal("acknowledged receipt still pending")
		}
		// The cleared receipt is on disk too, so a restart does not replay it.
		var saved backupState
		if raw, readErr := os.ReadFile(filepath.Join(dir, "state.json")); readErr != nil || json.Unmarshal(raw, &saved) != nil ||
			saved.PendingSchedule != nil || saved.Schedules["local"].Cron != q.Cron {
			t.Fatalf("confirmed delivery is not durable: %v", readErr)
		}
		err = nil // the final log reports the delivery result
	}
	got := f.value(`SELECT count(*)::text FROM audit WHERE request_id=$1 AND username='service/operator' AND action='UPDATE'
		AND entity_type='backup_schedule' AND subject='local' AND changes='{"cron":{"old_value":"0 2 * * *","new_value":"0 4 * * *"}}'::jsonb`, request)
	if got != "1" {
		t.Fatalf("expected one attributed schedule change, got %s", got)
	}
	// A journal written before the namespaced identities names the operator
	// plainly. It is delivered once, as the legacy operational identity.
	legacy := *restart.PendingSchedule
	legacy.ID, legacy.Actor = uuid(), "Operator"
	for i := 0; i < 2; i++ {
		b.state.PendingSchedule = &legacy
		err := b.deliverScheduleAudit(t.Context())
		if errors.Is(err, errBackupStatePublished) {
			// As above: without a confirmed directory fsync the journal stays
			// pending, so exercise the SQL delivery directly.
			if b.state.PendingSchedule == nil || b.state.PendingSchedule.ID != legacy.ID {
				t.Fatal("unconfirmed delivery dropped the legacy receipt")
			}
			err = b.writeScheduleAudit(t.Context(), &legacy)
		}
		if err != nil {
			t.Fatal(err)
		}
	}
	if f.value("SELECT count(*)::text FROM audit WHERE request_id=$1 AND username='legacy/Operator'", legacy.ID) != "1" {
		t.Fatal("a pre-upgrade schedule journal was not delivered as legacy/Operator")
	}
	if errors.Is(err, errBackupStatePublished) {
		t.Log("Host cannot confirm directory fsync; verified retained journal and idempotent PostgreSQL delivery")
	} else {
		t.Log("Verified durable schedule publication, restarted delivery, replay after SQL commit and journal cleanup")
	}
}

// A promotion's swap journal carries receipts for the schedules in effect.
// Recovery adopts them once per request ID into the durable state, and
// delivery then records them and clears that journal.
func TestEffectiveSchedulesAfterRestoreAreRetried(t *testing.T) {
	f := newTxFixture(t)
	cfg := f.owner.Config().ConnConfig.Copy()
	dir := t.TempDir()
	b := backupWorker{db: cfg, storageDir: dir, service: t.Context(), state: backupState{
		Schedules: map[string]backupSchedule{"local": {Cron: "0 3 * * *", Days: 14, Since: time.Now().UTC()}},
	}}
	receipts := b.effectiveReceipts("service/operator")
	if len(receipts) != 1 {
		t.Fatalf("got %d receipts for one effective schedule", len(receipts))
	}
	// A snapshot: the value before the restore is unknown, not zero.
	if days := receipts[0].Changes["retention_days"]; days["old_value"] != nil || days["new_value"] != 14 {
		t.Fatalf("the receipt reports a change instead of the effective value: %v", receipts[0].Changes)
	}
	// A stop before the swap journal is removed repeats the adoption. On a
	// host that cannot confirm directory syncs, adoption reports it (so the
	// swap journal stays) and keeps the published receipts.
	for range 2 {
		if err := b.adoptEffectiveSchedules(receipts); err != nil && !errors.Is(err, errBackupStatePublished) {
			t.Fatal(err)
		}
	}
	var saved backupState
	raw, err := os.ReadFile(filepath.Join(dir, "state.json"))
	if err != nil || json.Unmarshal(raw, &saved) != nil || len(saved.PendingEffective) != 1 || saved.PendingEffective[0].ID != receipts[0].ID {
		t.Fatalf("the adopted receipt was not journaled exactly once: %v", err)
	}
	request := saved.PendingEffective[0].ID
	err = b.deliverScheduleAudit(t.Context())
	if err != nil && !errors.Is(err, errBackupStatePublished) {
		t.Fatal(err)
	}
	if f.value("SELECT count(*)::text FROM audit WHERE request_id=$1 AND entity_type='backup_schedule'", request) != "1" {
		t.Fatal("the journaled receipt was not delivered")
	}
	if errors.Is(err, errBackupStatePublished) {
		// Windows cannot confirm a directory sync: the receipt stays journaled
		// and is delivered again idempotently.
		if len(b.state.PendingEffective) != 1 {
			t.Fatal("an unconfirmed journal update dropped the receipt")
		}
		t.Log("Host cannot confirm directory fsync; verified delivery and the retained journal")
	} else {
		var after backupState
		raw, err := os.ReadFile(filepath.Join(dir, "state.json"))
		if err != nil || json.Unmarshal(raw, &after) != nil || len(after.PendingEffective) != 0 || after.Schedules["local"].Days != 14 {
			t.Fatalf("a delivered receipt is still journaled on disk: %v", err)
		}
	}
}
