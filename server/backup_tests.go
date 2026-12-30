package main

import (
	"cmp"
	"context"
	"errors"
	"slices"
	"strings"
	"time"

	"github.com/minio/minio-go/v7"
)

// A restore test opens the archives of one target. The scheduled one takes the
// targets in turn, so that the copy in S3 is known to restore as well; what came
// of it is kept for each.

// backupTest is what the restore tests of a target's archives came to. An archive
// uploaded for a test belongs to no target.
type backupTest struct {
	// Since is when the worker began to watch the target's tests.
	Since time.Time `json:"since"`
	// Tried is when the last test began or ended, whatever became of it: one that
	// takes the worker down leaves the next turn to the other target.
	Tried *time.Time `json:"tried,omitempty"`
	// Passed is the end of the last test that passed; a restore opens an archive too.
	Passed *time.Time `json:"passed,omitempty"`
	// Failed is the end of the last test that failed, until one passes. A test that
	// was interrupted says nothing about the archive and changes neither.
	Failed *time.Time `json:"failed,omitempty"`
	// Untested counts the days without a test that passed, once they are too many
	// (offsiteTestDue). It is not part of the saved state.
	Untested int `json:"untested,omitempty"`
}

// offsiteTestAfter is how long the copy in S3 may go without a restore test that
// passed. With weekly tests its turn comes every other week, so one may fail.
const offsiteTestAfter = 35 * 24 * time.Hour

// seedTests begins to watch the targets' tests. An earlier release kept what came
// of them in the history only.
func (b *backupWorker) seedTests(now time.Time) {
	if b.state.Tests == nil {
		b.state.Tests = map[string]backupTest{}
	}
	for _, target := range []string{"local", "s3"} {
		if _, known := b.state.Tests[target]; known {
			continue
		}
		t := backupTest{Since: now}
		// The history begins with the last job.
		for _, r := range b.state.Recent {
			if r.Action != "probe" || r.Target != target {
				continue
			}
			passed := r.Outcome != "failed"
			if t.Tried == nil {
				t.Tried = &r.At
				if !passed {
					t.Failed = &r.At
				}
			}
			if passed {
				t.Passed = &r.At
				break
			}
		}
		if pr := b.state.Probe; pr != nil && pr.Target == target && t.Passed == nil {
			t.Tried, t.Passed = &pr.At, &pr.At
		}
		b.state.Tests[target] = t
	}
}

// noteTest records a test of a target's archive: running, ok or failed. Call under mu.
func (b *backupWorker) noteTest(target, outcome string, at time.Time) {
	t, watched := b.state.Tests[target]
	if !watched {
		return
	}
	t.Tried = &at
	switch outcome {
	case "ok":
		t.Passed, t.Failed = &at, nil
	case "failed":
		t.Failed = &at
	}
	b.state.Tests[target] = t
}

// testTurn lists the targets the scheduled test takes in turn, the next one
// first: those with a schedule of their own, and the local volume where none has
// one. Nothing is in S3 before its first backup. Call under mu.
func (b *backupWorker) testTurn() []string {
	turn := make([]string, 0, 2)
	for _, target := range []string{"local", "s3"} {
		if b.state.Schedules[target].Cron == "" || target == "s3" && (b.s3 == nil || b.state.Last["s3"].LastSuccess == nil) {
			continue
		}
		turn = append(turn, target)
	}
	if len(turn) == 0 {
		return append(turn, "local")
	}
	tried := func(target string) int64 {
		if at := b.state.Tests[target].Tried; at != nil {
			return at.Unix()
		}
		return 0
	}
	slices.SortStableFunc(turn, func(a, b string) int { return cmp.Compare(tried(a), tried(b)) })
	return turn
}

// scheduledTest names the newest archive of the target whose turn it is. A target
// that cannot be read, such as S3 without a connection, leaves this test to the
// other one and stays first for the next. The local volume steps in for S3 without
// a schedule of its own, too. Without any archive the name is empty.
func (b *backupWorker) scheduledTest() backupCommand {
	b.mu.Lock()
	turn := b.testTurn()
	b.mu.Unlock()
	if !slices.Contains(turn, "local") {
		turn = append(turn, "local")
	}
	for _, target := range turn {
		ctx, cancel := context.WithTimeout(b.service, 30*time.Second)
		files, err := b.listFiles(ctx, target)
		cancel()
		if err == nil && len(files) > 0 {
			return backupCommand{Action: "probe", Target: target, Name: files[0].Name}
		}
	}
	return backupCommand{}
}

// offsiteTestDue is since when no restore test passed with the copy in S3, and
// when one must have at the latest. Both are zero where nothing is copied there or
// the operator tests on the host. Call under mu.
func (b *backupWorker) offsiteTestDue() (since, due time.Time) {
	copies := b.state.Schedules["s3"]
	if b.s3 == nil || copies.Cron == "" || b.state.Last["s3"].LastSuccess == nil || operatorBackupsOnly() {
		return since, due
	}
	watched := b.state.Tests["s3"]
	since = watched.Since
	if watched.Passed != nil {
		since = *watched.Passed
	} else if copies.Since.After(since) {
		since = copies.Since
	}
	// The time runs from the first release that watches it, not from a test before.
	from := since
	if watched.Since.After(from) {
		from = watched.Since
	}
	due = from.Add(offsiteTestAfter)
	// Tests planned further apart than that bring its turn later: with two targets
	// it is the second one from then, and it needs some time.
	if schedule, err := parseBackupCron(b.state.Schedules["probe"].Cron); err == nil {
		if turn := schedule.Next(schedule.Next(from.In(time.Local))); !turn.IsZero() && turn.Add(24*time.Hour).After(due) {
			due = turn.Add(24 * time.Hour)
		}
	}
	return since, due
}

// offsiteUntested says that the copy in S3 waits too long for a restore test. Call under mu.
func (b *backupWorker) offsiteUntested(now time.Time) bool {
	_, due := b.offsiteTestDue()
	return !due.IsZero() && now.After(due)
}

// tests is what the pages learn of them. Call under mu.
func (b *backupWorker) tests(now time.Time) map[string]backupTest {
	known := map[string]backupTest{}
	for _, target := range []string{"local", "s3"} {
		if target == "s3" && b.s3 == nil {
			continue
		}
		t := b.state.Tests[target]
		if target == "s3" && b.offsiteUntested(now) {
			since, _ := b.offsiteTestDue()
			t.Untested = int(now.Sub(since) / (24 * time.Hour))
		}
		known[target] = t
	}
	return known
}

var errUploadDiffers = errors.New("The S3 storage does not hold the backup as it was sent.")

// What reading an upload back came to: both agree, only the size could be
// compared, or the storage did not answer.
const (
	uploadSame   = "same"
	uploadSize   = "size"
	uploadUnread = "unread"
)

// checkUpload compares what the storage holds with what was sent. sent carries the
// ETag of the upload: the storage made it from bytes whose checksum it had
// compared, so the same one stands for the same content. Some give an upload in
// parts another kind of ETag later; then the size has to do.
func checkUpload(sent minio.UploadInfo, held minio.ObjectInfo, err error) (string, error) {
	if err != nil {
		if minio.ToErrorResponse(err).Code == minio.NoSuchKey {
			return "", errUploadDiffers
		}
		return uploadUnread, nil
	}
	if held.Size != sent.Size {
		return "", errUploadDiffers
	}
	if sent.ETag == "" || held.ETag == "" || strings.Contains(sent.ETag, "-") != strings.Contains(held.ETag, "-") {
		return uploadSize, nil
	}
	if !strings.EqualFold(sent.ETag, held.ETag) {
		return "", errUploadDiffers
	}
	return uploadSame, nil
}
