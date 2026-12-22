package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/minio/minio-go/v7"
)

func TestOperatorModePreservesDisabledProbeSchedule(t *testing.T) {
	now := time.Now().UTC()
	previous := now.Add(-24 * time.Hour)
	worker := backupWorker{state: backupState{
		Schedules: map[string]backupSchedule{"probe": {Cron: "0 * * * *", Since: previous}},
		Last:      map[string]backupHealth{"probe": {LastSuccess: &previous}},
	}}
	t.Setenv("BONFIRE_BACKUP_OPERATOR_ONLY", "true")
	disabled := worker.health("probe", now)
	if disabled.Enabled || disabled.Due || disabled.Next != nil || disabled.LastSuccess != &previous {
		t.Fatalf("disabled probe reported scheduled work or lost history: %+v", disabled)
	}
	t.Setenv("BONFIRE_BACKUP_OPERATOR_ONLY", "false")
	enabled := worker.health("probe", now)
	if !enabled.Enabled || !enabled.Due || enabled.Next == nil {
		t.Fatalf("compatibility mode lost the existing probe schedule: %+v", enabled)
	}
}

func TestLocalBackupRetentionAndRecoveryCandidates(t *testing.T) {
	b := backupWorker{storageDir: t.TempDir()}
	t.Setenv("BONFIRE_BACKUP_SCRATCH", t.TempDir())
	first := "bonfire-20260101T000000Z-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.dump.enc"
	second := "bonfire-20260102T000000Z-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb.dump.enc"
	subdir := "bonfire-20260103T000000Z-cccccccccccccccccccccccccccccccc.dump.enc"
	base := time.Now().UTC().AddDate(0, 0, -30)
	for i, name := range []string{first, second, "other-file"} {
		path := filepath.Join(b.storageDir, name)
		if err := os.WriteFile(path, []byte("unfinished encrypted archive"), 0600); err != nil {
			t.Fatal(err)
		}
		at := base.Add(time.Duration(i) * time.Hour)
		if err := os.Chtimes(path, at, at); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.Mkdir(filepath.Join(b.storageDir, subdir), 0700); err != nil {
		t.Fatal(err)
	}
	// A negative number, as in a damaged state file, keeps everything too.
	for _, days := range []int{0, -1} {
		if err := b.prune(t.Context(), "local", days); err != nil {
			t.Fatal(err)
		}
	}
	files, err := b.listFiles(t.Context(), "local")
	if err != nil || len(files) != 2 || files[0].Name != second || files[1].Name != first {
		t.Fatalf("zero retention, newest first: %+v, %v", files, err)
	}
	if err = b.prune(t.Context(), "local", 1); err != nil {
		t.Fatal(err)
	}
	if _, err = os.Stat(filepath.Join(b.storageDir, first)); !os.IsNotExist(err) {
		t.Fatalf("expired archive: %v", err)
	}
	for _, name := range []string{second, "other-file", subdir} {
		if _, err = os.Stat(filepath.Join(b.storageDir, name)); err != nil {
			t.Fatal(err)
		}
	}
	if _, err = b.openArchive(t.Context(), "local", subdir); err == nil {
		t.Fatal("backup directory accepted as file")
	}
	if _, err = b.openArchive(t.Context(), "upload", second); err == nil {
		t.Fatal("local archive accepted as an uploaded candidate")
	}
	if err = os.Mkdir(filepath.Join(b.storageDir, "uploads"), 0700); err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(b.storageDir, "uploads", second), []byte("uploaded candidate"), 0600); err != nil {
		t.Fatal(err)
	}
	candidate, err := b.openArchive(t.Context(), "upload", second)
	if err != nil {
		t.Fatal(err)
	}
	content, err := io.ReadAll(candidate)
	if closeErr := candidate.Close(); closeErr != nil {
		t.Fatal(closeErr)
	}
	if err != nil || string(content) != "uploaded candidate" {
		t.Fatalf("wrong source: %q, %v", content, err)
	}
	name, _, fingerprint, err := b.stage(t.Context(), "local", second)
	if err == nil || name != "" || fingerprint != "" {
		t.Fatalf("invalid archive staged as %q, %q, error %v", name, fingerprint, err)
	}
	jobs, err := filepath.Glob(filepath.Join(b.storageDir, ".job-*"))
	if err != nil || len(jobs) != 0 {
		t.Fatalf("temporary candidate leaked: %v, %v", jobs, err)
	}
}

func TestBackupScratchSeparatesPlaintextFromRetainedFiles(t *testing.T) {
	b := backupWorker{storageDir: t.TempDir()}
	scratch := t.TempDir()
	t.Setenv("BONFIRE_BACKUP_SCRATCH", scratch)
	dir, err := b.newBackupScratch()
	if err != nil {
		t.Fatal(err)
	}
	resolved, err := filepath.EvalSymlinks(scratch)
	if err != nil {
		t.Fatal(err)
	}
	if filepath.Dir(dir) != resolved {
		t.Fatalf("unexpected scratch location: %s", dir)
	}
	// Model an interrupted worker: leave the plaintext present while a
	// separate reader enumerates the retained archive volume.
	if err := os.WriteFile(filepath.Join(dir, "db.dump"), []byte("synthetic dump"), 0600); err != nil {
		t.Fatal(err)
	}
	if retained, err := os.ReadDir(b.storageDir); err != nil || len(retained) != 0 {
		t.Fatalf("retained storage contains scratch: %v, %v", retained, err)
	}
	child := filepath.Join(b.storageDir, "plaintext")
	if err := os.Mkdir(child, 0700); err != nil {
		t.Fatal(err)
	}
	for _, invalid := range []string{b.storageDir, child, filepath.Join(scratch, "missing")} {
		t.Setenv("BONFIRE_BACKUP_SCRATCH", invalid)
		if _, err := b.newBackupScratch(); err == nil {
			t.Fatalf("invalid scratch %q fell back to persistent storage", invalid)
		}
	}
}

func TestLongLocalBackupLeavesOtherDueTargetsFirst(t *testing.T) {
	t.Setenv("BONFIRE_BACKUP_OPERATOR_ONLY", "false")
	start := time.Date(2026, 1, 4, 12, 0, 0, 0, time.Local)
	s := backupSchedule{Cron: "* * * * *", Since: start}
	b := backupWorker{s3: &minio.Client{}, state: backupState{
		Schedules: map[string]backupSchedule{"local": s, "s3": s, "probe": s},
		Last:      map[string]backupHealth{},
	}}
	now := start.Add(time.Minute)
	for _, want := range []string{"local", "s3", "probe"} {
		due := b.dueTargets(now)
		if len(due) != 3 || due[0] != want {
			t.Fatalf("next target at %v: got %v, expected %s first", now, due, want)
		}
		at := now
		b.state.Last[want] = backupHealth{LastAttempt: &at}
		now = now.Add(2 * time.Minute)
	}
	b.active = true
	if due := b.dueTargets(now); len(due) != 0 {
		t.Fatalf("overlap with active job: %v", due)
	}
}

func TestBackupMetricsKeepOverdueTargetsVisible(t *testing.T) {
	now := backupNow().Truncate(time.Minute)
	start := now.Add(-time.Hour)
	s := backupSchedule{Cron: "* * * * *", Since: start}
	// Simulate a restart after S3 credentials were removed with the schedule still enabled.
	b := backupWorker{state: backupState{
		Schedules: map[string]backupSchedule{"local": {Cron: "@every 24h", Since: start}, "s3": s},
		Last:      map[string]backupHealth{"local": {LastSuccess: &now}, "s3": {LastAttempt: &now, Outcome: "failed"}},
	}}
	w := httptest.NewRecorder()
	b.scheduleMetrics(w, httptest.NewRequest("GET", "/metrics", nil))
	lines := strings.Split(w.Body.String(), "\n")
	if len(lines) != 5 || !slices.Contains(lines, `bonfire_backup_last_success_timestamp_seconds{target="s3"} 0`) ||
		!slices.Contains(lines, `bonfire_backup_overdue_seconds{target="local"} 0`) {
		t.Fatalf("unexpected target metrics: %v", lines)
	}
	for _, line := range lines {
		if age, ok := strings.CutPrefix(line, `bonfire_backup_overdue_seconds{target="s3"} `); ok {
			seconds, err := strconv.Atoi(age)
			if err == nil && seconds >= 59*60 {
				return
			}
		}
	}
	t.Fatalf("missing overdue off-site backup: %v", lines)
}

// The status the overview reads names the same overdue time as the metric,
// and nothing for a schedule that is on time.
func TestBackupHealthNamesOverdueTime(t *testing.T) {
	now := backupNow().Truncate(time.Minute)
	start := now.Add(-3 * time.Hour)
	b := backupWorker{state: backupState{
		Schedules: map[string]backupSchedule{"local": {Cron: "@every 1h", Since: start}, "probe": {Cron: "@every 24h", Since: start}},
		Last:      map[string]backupHealth{"local": {LastAttempt: &now, Outcome: "failed"}, "probe": {LastSuccess: &now, Outcome: "ok"}},
	}}
	if late := b.health("local", now).Overdue; late != 2*60*60 {
		t.Fatalf("local overdue %d seconds, want two hours", late)
	}
	if late := b.health("probe", now).Overdue; late != 0 {
		t.Fatalf("an on-time restore test is overdue by %d seconds", late)
	}
	if stored := b.state.Last["local"].Overdue; stored != 0 {
		t.Fatalf("the overdue time was stored in the state: %d", stored)
	}
	// An S3 schedule whose settings were removed cannot run, and still falls overdue.
	b.state.Schedules["s3"] = backupSchedule{Cron: "@every 1h", Since: start}
	if h := b.health("s3", now); h.Enabled || h.Overdue != 2*60*60 {
		t.Fatalf("S3 without settings: enabled %v, overdue %d seconds, want off and two hours", h.Enabled, h.Overdue)
	}
}

func TestBackupMetricsReportInvalidEnabledSchedules(t *testing.T) {
	for _, spec := range []string{"TZ=Europe/Vienna", "0 0 31 2 *"} {
		b := backupWorker{state: backupState{Schedules: map[string]backupSchedule{"s3": {Cron: spec, Since: backupNow()}}}}
		w := httptest.NewRecorder()
		b.scheduleMetrics(w, httptest.NewRequest("GET", "/metrics", nil))
		if !strings.Contains(w.Body.String(), "bonfire_backup_schedule_invalid{target=\"s3\"} 1\n") {
			t.Errorf("schedule %q missing from invalid-schedule metric: %s", spec, w.Body.String())
		}
	}
}

func TestBackupStateWriteKeepsLastValidRecord(t *testing.T) {
	dir := t.TempDir()
	b := &backupWorker{storageDir: dir}
	path := filepath.Join(dir, "state.json")
	if err := b.saveBackupJSON("unrelated.json", true); err == nil {
		t.Fatal("accepted an unrelated backup state filename")
	}
	if err := b.saveBackupJSON("state.json", map[string]string{"receipt": "checked"}); err != nil && !errors.Is(err, errBackupStatePublished) {
		t.Fatal(err)
	}
	// Encoding may fail after the staging file exists. The published receipt is immutable until replacement.
	if err := b.saveBackupJSON("state.json", make(chan int)); err == nil || errors.Is(err, errBackupStatePublished) {
		t.Fatalf("invalid value published, error %v", err)
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var data map[string]string
	if err = json.Unmarshal(raw, &data); err != nil || data["receipt"] != "checked" {
		t.Fatalf("last receipt lost: %s, %v", raw, err)
	}
	entries, err := os.ReadDir(dir)
	if err != nil || len(entries) != 1 || entries[0].Name() != "state.json" {
		t.Fatalf("temporary state left behind: %v, %v", entries, err)
	}
}

func TestBackupUploadRefusesAnOccupiedSlotOrInvalidBody(t *testing.T) {
	b := backupWorker{storageDir: t.TempDir()}
	b.uploadSlot.Lock()
	busy := httptest.NewRecorder()
	b.upload(busy, httptest.NewRequest("POST", "/upload", bytes.NewBufferString("synthetic candidate")))
	b.uploadSlot.Unlock()
	if busy.Code != http.StatusConflict {
		t.Fatalf("busy upload returned %d", busy.Code)
	}
	server := httptest.NewServer(http.HandlerFunc(b.upload))
	defer server.Close()
	send := func(size int) int {
		t.Helper()
		response, err := server.Client().Post(server.URL, "application/octet-stream", bytes.NewReader(make([]byte, size)))
		if err != nil {
			t.Fatal(err)
		}
		defer response.Body.Close()
		if _, err = io.Copy(io.Discard, response.Body); err != nil {
			t.Fatal(err)
		}
		return response.StatusCode
	}
	if code := send(12); code != http.StatusUnprocessableEntity {
		t.Fatalf("short upload returned %d", code)
	}
	b.mu.Lock()
	b.active = true
	b.mu.Unlock()
	if code := send(50); code != http.StatusConflict {
		t.Fatalf("active job allowed upload: %d", code)
	}
	// Refused before the archive travels: nothing was stored on the way.
	if _, err := os.Stat(filepath.Join(b.storageDir, "uploads")); !os.IsNotExist(err) {
		t.Fatalf("an upload beside a job was received: %v", err)
	}
}

func TestScheduledBackupRetriesFromTheLastAttempt(t *testing.T) {
	at := time.Date(2026, 1, 4, 12, 15, 0, 0, time.Local)
	last := at.Add(11 * time.Minute)
	priorSuccess := at.Add(-time.Hour)
	b := backupWorker{state: backupState{
		Schedules: map[string]backupSchedule{"local": {Cron: "*/10 * * * *", Since: at}, "s3": {Cron: "* * * * *", Since: at}},
		Last:      map[string]backupHealth{"local": {LastAttempt: &last, LastSuccess: &priorSuccess, Outcome: "failed"}},
	}}
	h := b.health("local", last)
	if !h.Enabled || h.Due || h.Next == nil || !h.Next.Equal(time.Date(2026, 1, 4, 12, 30, 0, 0, time.Local)) {
		t.Fatalf("did not reschedule from failed attempt: %+v", h)
	}
	if !b.health("local", *h.Next).Due || b.health("s3", last.Add(time.Hour)).Enabled {
		t.Fatal("incorrect due or enabled state")
	}
}
