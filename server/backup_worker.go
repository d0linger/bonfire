package main

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"maps"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/minio/minio-go/v7"
	"github.com/robfig/cron/v3"
)

type backupSchedule struct {
	Cron  string    `json:"cron"`
	Days  int       `json:"days"`
	Since time.Time `json:"since"`
	// Bookings: also after something was entered (bookingRun). Cron is weeklyRun
	// then, the run without anything new.
	Bookings bool `json:"bookings,omitempty"`
	// Steps: kept in steps (retain). Days is 0 then, so that a release that does
	// not know the steps keeps every archive.
	Steps bool `json:"steps,omitempty"`
}
type backupResult struct {
	// Job is the identifier the worker issued when it accepted the job.
	Job     string    `json:"job,omitempty"`
	Action  string    `json:"action"`
	Target  string    `json:"target"`
	At      time.Time `json:"at"`
	Outcome string    `json:"outcome"`
	Message string    `json:"message"`
	Actor   string    `json:"actor"`
	// Retry is which automatic repeat of a failed scheduled backup this was.
	Retry int `json:"retry,omitempty"`
	// Name is the archive the job wrote or opened, where it came that far.
	Name string `json:"name,omitempty"`
}
type backupReceipt struct {
	Target, Name, Hash string
	Manifest           backupManifest
	At                 time.Time
	// Chains is how far the audit log reaches in it: what lies behind is lost with its restore.
	Chains []chainEnd `json:",omitempty"`
}
type backupHealth struct {
	Enabled     bool       `json:"enabled"`
	Due         bool       `json:"due"`
	Next        *time.Time `json:"next,omitempty"`
	LastSuccess *time.Time `json:"lastSuccess,omitempty"`
	LastAttempt *time.Time `json:"lastAttempt,omitempty"`
	Outcome     string     `json:"outcome"`
	// Overdue counts the seconds since the schedule's next success was due,
	// as the overdue metric does; the overview warns an admin from it.
	Overdue int64 `json:"overdue,omitempty"`
	// Blocked says why scheduled and manual jobs are held back.
	Blocked string `json:"blocked,omitempty"`
	// Tries counts the attempts of the last regular run, and RetryAt is when a
	// failed one is repeated (planRetry). Both are part of the saved state.
	Tries   int        `json:"tries,omitempty"`
	RetryAt *time.Time `json:"retryAt,omitempty"`
	// Saved is how far the last archive reaches, and New what was entered since,
	// known while a schedule follows it. Only Saved is part of the saved state.
	Saved *savedBooks   `json:"saved,omitempty"`
	New   *enteredBooks `json:"new,omitempty"`
	// Upload is what reading the last archive back from S3 came to (checkUpload).
	Upload string `json:"upload,omitempty"`
}
type backupState struct {
	Schedules       map[string]backupSchedule `json:"schedules"`
	PendingSchedule *scheduleChange           `json:"pendingScheduleAudit,omitempty"`
	// PendingEffective are receipts for the schedules in effect after a
	// promotion, kept until the restored database has them.
	PendingEffective []scheduleChange        `json:"pendingEffectiveSchedules,omitempty"`
	Recent           []backupResult          `json:"recent"`
	Last             map[string]backupHealth `json:"last"`
	Probe            *backupReceipt          `json:"receipt"`
	Tests            map[string]backupTest   `json:"tests,omitempty"`
	KeyCopy          *backupKeyCopy          `json:"keyCopy,omitempty"`
	Seals            *logSeals               `json:"logSeals,omitempty"`
	// Told says when the alert address last heard of what lasts (remind).
	Told map[string]time.Time `json:"told,omitempty"`
}
type backupWorker struct {
	storageDir string
	// alert, when the operator set one, hears of each failed job.
	alert *backupAlert
	beat  *backupHeartbeat
	// premigrated: this start has its backup before the migration, so a
	// retried migration does not take another.
	premigrated bool
	// premigrationJob: the backup a migration waits for. A wait that ran out
	// takes it up again instead of starting another.
	premigrationJob string
	// migrating: a start's backup and migration are under way; scheduled
	// jobs wait, so they cannot take the slot between the two.
	migrating bool
	service   context.Context
	jobs      sync.WaitGroup
	db        *pgx.ConnConfig
	// toolTLS is what pg_dump and pg_restore receive besides the target,
	// decided once at start (runBackupWorker).
	toolTLS []string
	// key opens and seals the archives; keyMissing holds jobs back that need
	// it, and keyTold says that the alert for it was sent. They are set at
	// start (loadKey), before each job and, between jobs, with each status
	// (haveKey).
	key        []byte
	keyDir     string
	keyMissing bool
	keyTold    bool
	// space is the room for archives at the last look between two jobs.
	space *backupSpace
	// entered is what each target's last archive does not hold (readEntered).
	entered map[string]*enteredBooks
	// historyRead: the database said when it listed the last archive,
	// lastListed, and whether the last check of the audit log found it altered,
	// logBroken and booksHeld. Only the tick uses historyAsked.
	historyRead  bool
	logBroken    bool
	booksHeld    bool
	lastListed   time.Time
	historyAsked time.Time
	// For remind: until when no job could start, whether messages are on their
	// way, and when to try again after one was not delivered.
	heldUntil   time.Time
	reminding   bool
	remindAfter time.Time
	// For sealDue: whether the log is being sealed, whether that came to an end
	// since the start, whatever became of it, and when to try again.
	sealing        bool
	sealTried      bool
	sealAfter      time.Time
	s3             *minio.Client
	bucket, prefix string
	uploadSlot     sync.Mutex
	mu             sync.Mutex
	state          backupState
	active         bool
	// running is the job that active stands for, until its result is final.
	running   string
	promoting bool
	// ready is set once the start-up migration has succeeded; until then
	// the app does not start (operator-backup ready). The health check reads
	// it without mu, which a job holds while it writes to the database.
	ready atomic.Bool
}

// State and its pending receipt are published by the same atomic rename. The
// request ID survives a crash after the database commit but before cleanup.
type scheduleChange struct {
	ID, Actor, Target string
	At                time.Time
	Changes           map[string]map[string]any
}

func scheduleChanges(before, after backupSchedule) map[string]map[string]any {
	changes := make(map[string]map[string]any)
	if before.Cron != after.Cron {
		changes["cron"] = map[string]any{"old_value": auditCron(before.Cron), "new_value": auditCron(after.Cron)}
	}
	if before.Days != after.Days {
		changes["retention_days"] = map[string]any{"old_value": before.Days, "new_value": after.Days}
	}
	if before.Bookings != after.Bookings {
		changes["after_bookings"] = map[string]any{"old_value": before.Bookings, "new_value": after.Bookings}
	}
	if before.Steps != after.Steps {
		changes["kept_in_steps"] = map[string]any{"old_value": before.Steps, "new_value": after.Steps}
	}
	return changes
}

func parseBackupCron(spec string) (cron.Schedule, error) {
	// A timezone prefix requires a following expression. Check the separator
	// before handing settings from older workers to the cron parser.
	if (strings.HasPrefix(spec, "TZ=") || strings.HasPrefix(spec, "CRON_TZ=")) && !strings.Contains(spec, " ") {
		return nil, errors.New("invalid backup schedule")
	}
	return cron.ParseStandard(spec)
}

func auditCron(spec string) string {
	if len(spec) > 256 {
		return "***REDACTED***"
	}
	if spec != "" {
		if _, err := parseBackupCron(spec); err != nil {
			return "***REDACTED***"
		}
	}
	return spec
}

// Call under mu (or during startup). Re-publishing the state first also
// recovers a previous successful rename with an unconfirmed directory sync.
func (b *backupWorker) deliverScheduleAudit(ctx context.Context) error {
	if err := b.deliverEffectiveSchedules(ctx); err != nil {
		return err
	}
	change := b.state.PendingSchedule
	if change == nil {
		return nil
	}
	if err := b.persist(); err != nil {
		return err
	}
	if err := b.writeScheduleAudit(ctx, change); err != nil {
		return err
	}
	b.state.PendingSchedule = nil
	if err := b.persist(); err != nil {
		b.state.PendingSchedule = change
		return err
	}
	return nil
}

// effectiveReceipts lists receipts for the schedules in effect. A promotion
// stores them in its swap journal before the cutover, because the restored
// database's audit history ends at the archive while the schedules
// (state.json) stay. Call under mu.
func (b *backupWorker) effectiveReceipts(actor string) []scheduleChange {
	var receipts []scheduleChange
	for _, target := range slices.Sorted(maps.Keys(b.state.Schedules)) {
		s := b.state.Schedules[target]
		// A snapshot of the values in effect: the value before the restore is
		// unknown (null), not empty or zero, which would mean "no schedule"
		// or unlimited retention.
		changes := map[string]map[string]any{
			"cron":           {"old_value": nil, "new_value": auditCron(s.Cron)},
			"retention_days": {"old_value": nil, "new_value": s.Days},
			"after_bookings": {"old_value": nil, "new_value": s.Bookings},
			"kept_in_steps":  {"old_value": nil, "new_value": s.Steps},
		}
		receipts = append(receipts, scheduleChange{uuid(), actor, target, backupNow(), changes})
	}
	return receipts
}

// adoptEffectiveSchedules moves the receipts of a swap that went live into
// the worker state (recoverSwap, before it removes the swap journal). A
// repeated recovery adds no request ID twice. Any error keeps the swap
// journal, so its receipts always have a durable copy: the state file is
// published again even when every receipt is already pending, and an
// unconfirmed directory sync (errBackupStatePublished) is an error too. The
// receipts then stay in memory, because the renamed file holds them; a later
// recovery adopts the same IDs again.
func (b *backupWorker) adoptEffectiveSchedules(receipts []scheduleChange) error {
	if len(receipts) == 0 {
		return nil
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	kept := len(b.state.PendingEffective)
	for _, receipt := range receipts {
		if !slices.ContainsFunc(b.state.PendingEffective, func(p scheduleChange) bool { return p.ID == receipt.ID }) {
			b.state.PendingEffective = append(b.state.PendingEffective, receipt)
		}
	}
	err := b.persist()
	if err != nil && !errors.Is(err, errBackupStatePublished) {
		b.state.PendingEffective = b.state.PendingEffective[:kept]
	}
	return err
}

// deliverEffectiveSchedules writes the journaled receipts (idempotent by
// request ID) and removes each one once the database has it.
func (b *backupWorker) deliverEffectiveSchedules(ctx context.Context) error {
	for len(b.state.PendingEffective) > 0 {
		change := b.state.PendingEffective[0]
		if err := b.writeScheduleAudit(ctx, &change); err != nil {
			return err
		}
		b.state.PendingEffective = b.state.PendingEffective[1:]
		if err := b.persist(); err != nil {
			b.state.PendingEffective = append([]scheduleChange{change}, b.state.PendingEffective...)
			return err
		}
	}
	return nil
}

func (b *backupWorker) writeScheduleAudit(ctx context.Context, change *scheduleChange) error {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	c, err := b.connect(ctx, b.db.Database)
	if err != nil {
		return err
	}
	defer c.Close(ctx)
	_, err = c.Exec(ctx, `INSERT INTO audit(at,username,action,subject,entity_type,changes,request_id)
		VALUES($1,$2,'UPDATE',$3,'backup_schedule',$4,$5)
		ON CONFLICT(request_id) WHERE request_id IS NOT NULL DO NOTHING`,
		change.At, storedJournalActor(change.Actor), change.Target, change.Changes, change.ID)
	return err
}

func (b *backupWorker) setSchedule(ctx context.Context, q backupCommand, actor string) error {
	if err := b.deliverScheduleAudit(ctx); err != nil {
		return err
	}
	prev := b.state.Schedules[q.Target]
	next := backupSchedule{Cron: q.Cron, Days: q.Days, Since: prev.Since, Bookings: q.Bookings, Steps: q.Steps}
	if next == prev {
		return nil
	}
	edited := backupNow()
	replanned := next.Cron != prev.Cron || next.Bookings != prev.Bookings
	if replanned {
		next.Since = edited
	}
	b.state.PendingSchedule = &scheduleChange{uuid(), actor, q.Target, edited, scheduleChanges(prev, next)}
	b.state.Schedules[q.Target] = next
	// A changed schedule plans anew: a repeat under the earlier one is off.
	last, ran := b.state.Last[q.Target]
	if h := last; ran && replanned {
		h.Tries, h.RetryAt = 0, nil
		b.state.Last[q.Target] = h
	}
	if err := b.persist(); err != nil {
		if !errors.Is(err, errBackupStatePublished) {
			b.state.PendingSchedule = nil
			b.state.Schedules[q.Target] = prev
			if ran {
				b.state.Last[q.Target] = last
			}
		}
		return err
	}
	return b.deliverScheduleAudit(ctx)
}

func (b *backupWorker) storageRoot() string {
	if b.storageDir != "" {
		return b.storageDir
	}
	return backupHome
}

func (b *backupWorker) persist() error {
	return b.saveBackupJSON("state.json", b.state)
}
func backupNow() time.Time { return time.Now().UTC() }
func writeBackupJSON(w http.ResponseWriter, data any) {
	w.Header().Set("Content-Type", "application/json")
	if err := json.NewEncoder(w).Encode(data); err != nil {
		log.Print("Backup response interrupted")
	}
}
func badBackup(w http.ResponseWriter, msg string) { http.Error(w, msg, http.StatusUnprocessableEntity) }

func (b *backupWorker) health(target string, now time.Time) backupHealth {
	sched := b.state.Schedules[target]
	h := b.last(target)
	h.Due = false
	h.Next = nil
	h.Overdue = 0
	h.Blocked = ""
	if b.state.PendingSchedule != nil {
		h.Blocked = "The audit receipt of the last schedule change is not written yet."
	}
	h.Enabled = sched.Cron != "" && (target != "s3" || b.s3 != nil) && (target != "probe" || !operatorBackupsOnly())
	// A schedule that can no longer run, such as S3 after its settings were
	// removed, still falls overdue, as its metric does.
	if sched.Cron != "" && (target != "probe" || !operatorBackupsOnly()) {
		if deadline := successDeadline(sched, h); !deadline.IsZero() && now.After(deadline) {
			h.Overdue = int64(now.Sub(deadline) / time.Second)
		}
	}
	// A schedule that cannot run repeats nothing.
	if !h.Enabled {
		h.RetryAt = nil
		return h
	}
	next := regularRun(sched, h)
	// A regular run that is due takes the place of a repeat still waiting.
	if h.RetryAt != nil && (next.IsZero() || next.After(now)) {
		next = *h.RetryAt
	} else {
		h.RetryAt = nil
		if run := bookingRun(sched, h); !run.IsZero() && (next.IsZero() || run.Before(next)) {
			next = run
		}
	}
	if next.IsZero() {
		return h
	}
	h.Next = &next
	h.Due = !next.After(now)
	return h
}

// last is what the saved state says of a target's runs, with what was entered
// since the last archive.
func (b *backupWorker) last(target string) backupHealth {
	h := b.state.Last[target]
	h.New = b.entered[target]
	return h
}

// successDeadline is when a schedule's next success is due: its first run
// after the later of its start and its last success, or earlier with something
// new to save. It is zero for a schedule without a valid future run.
func successDeadline(s backupSchedule, h backupHealth) time.Time {
	since := s.Since
	if h.LastSuccess != nil && h.LastSuccess.After(since) {
		since = *h.LastSuccess
	}
	cron, err := parseBackupCron(s.Cron)
	if err != nil {
		return time.Time{}
	}
	deadline := cron.Next(since.In(time.Local))
	if s.Bookings && h.New != nil && (deadline.IsZero() || h.New.due().Before(deadline)) {
		return h.New.due()
	}
	return deadline
}

// readiness answers the health check with one value, whatever the size of
// the archive list or the state of the storage.
func (b *backupWorker) readiness(w http.ResponseWriter, _ *http.Request) {
	writeBackupJSON(w, map[string]bool{"ready": b.ready.Load()})
}

func (b *backupWorker) status(w http.ResponseWriter, r *http.Request) {
	files := []backupFile{}
	if r.URL.Query().Get("files") != "none" {
		var err error
		if files, err = b.listFiles(r.Context(), "local"); err != nil {
			http.Error(w, "Could not read local backups.", 503)
			return
		}
	}
	remoteErr := ""
	if b.s3 != nil && r.URL.Query().Get("files") == "all" {
		ctx, cancel := context.WithTimeout(r.Context(), 8*time.Second)
		defer cancel()
		remote, e := b.listFiles(ctx, "s3")
		if e != nil {
			remoteErr = "Could not retrieve the S3 file list."
		} else {
			files = append(files, remote...)
		}
	}
	sort.Slice(files, func(i, j int) bool { return files[i].At.After(files[j].At) })
	b.mu.Lock()
	defer b.mu.Unlock()
	now := backupNow()
	// A restore whose journal outlives its job is not settled yet.
	_, journal := os.Stat(filepath.Join(b.storageRoot(), ".swap.json"))
	writeBackupJSON(w, map[string]any{"restorePending": journal == nil && !b.promoting, "keyMissing": !b.haveKey(), "active": b.active, "running": b.running, "ready": b.ready.Load(), "files": files, "s3Configured": b.s3 != nil, "s3Error": remoteErr, "schedules": b.state.Schedules, "recent": b.state.Recent, "receipt": b.state.Probe, "local": b.health("local", now), "s3": b.health("s3", now), "probe": b.health("probe", now), "timezone": time.Local.String(),
		"tests": b.tests(now), "testTurn": b.testTurn(),
		"keyCopy": b.keyCopyStatus(now), "space": b.space, "unprotected": b.unprotected(now), "logSeals": b.sealStatus(now)})
}

func (b *backupWorker) audit(actor, action, subject string) error {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	c, err := b.connect(ctx, b.db.Database)
	if err != nil {
		return err
	}
	defer c.Close(ctx)
	_, err = c.Exec(ctx, "INSERT INTO audit(username,action,subject) VALUES($1,$2,$3)", actor, "Backup · "+action, subject)
	return err
}

func (b *backupWorker) command(w http.ResponseWriter, r *http.Request) {
	var q backupCommand
	r.Body = http.MaxBytesReader(w, r.Body, 16<<10)
	if read(r, &q) != nil {
		badBackup(w, "Invalid job.")
		return
	}
	actor := r.Header.Get("X-Bonfire-Actor")
	if q.Action == "schedule" {
		if q.Target != "local" && q.Target != "s3" && q.Target != "probe" || q.Days < 0 || q.Days > 3650 {
			badBackup(w, "Invalid destination or retention period.")
			return
		}
		if q.Bookings {
			if q.Cron != "" {
				badBackup(w, "Enter a valid schedule with a future occurrence.")
				return
			}
			q.Cron = weeklyRun
		}
		if q.Steps {
			q.Days = 0
		}
		if q.Cron != "" {
			if len(q.Cron) > 256 {
				badBackup(w, "The schedule must fit in 256 bytes.")
				return
			}
			schedule, err := parseBackupCron(q.Cron)
			if err != nil || schedule.Next(backupNow().In(time.Local)).IsZero() {
				badBackup(w, "Enter a valid schedule with a future occurrence.")
				return
			}
		}
		if q.Target == "s3" && q.Cron != "" && b.s3 == nil {
			badBackup(w, "S3 is not configured.")
			return
		}
		// A restore test follows its own times and has no archives to keep.
		if q.Target == "probe" && (q.Bookings || q.Steps) {
			badBackup(w, "Invalid destination or retention period.")
			return
		}
		b.mu.Lock()
		defer b.mu.Unlock()
		if b.promoting {
			http.Error(w, "A database restore is in progress.", http.StatusConflict)
			return
		}
		if err := b.setSchedule(r.Context(), q, actor); err != nil {
			http.Error(w, "Schedule update could not be confirmed. Refresh the settings and retry.", http.StatusServiceUnavailable)
			return
		}
		writeBackupJSON(w, true)
		return
	}
	if q.Action == "keycopy" {
		b.mu.Lock()
		defer b.mu.Unlock()
		// Its audit record would stay in the database that is replaced.
		if b.promoting {
			http.Error(w, "A database restore is in progress.", http.StatusConflict)
			return
		}
		if status, err := b.checkKeyCopy(q.Copy, actor); err != nil {
			http.Error(w, err.Error(), status)
			return
		}
		writeBackupJSON(w, true)
		return
	}
	job, err := b.startIfDue(q, actor, "")
	if err != nil {
		badBackup(w, err.Error())
		return
	}
	w.WriteHeader(202)
	// The operator's restore waits for the result that carries this identifier.
	if q.Action == "restore" {
		writeBackupJSON(w, map[string]string{"job": job})
		return
	}
	writeBackupJSON(w, true)
}

func (b *backupWorker) start(q backupCommand, actor string) error {
	_, err := b.startIfDue(q, actor, "")
	return err
}

// backupJobTimeout bounds one job; the operator's restore command waits a little longer.
const backupJobTimeout = 2 * time.Hour

func operatorBackupsOnly() bool {
	return os.Getenv("BONFIRE_BACKUP_OPERATOR_ONLY") == "true"
}

// operatorActor is the audit identity of commands sent from the host with
// operator-backup. The app never sends it: it names the signed-in account.
const operatorActor = "service/operator"

// startIfDue starts a job and returns the identifier its result will carry.
// A scheduled job that is not due starts nothing and returns no identifier.
func (b *backupWorker) startIfDue(q backupCommand, actor, schedule string) (string, error) {
	if operatorBackupsOnly() && (q.Action == "probe" || q.Action == "promote" || q.Action == "restore") {
		return "", errors.New("Restore requires the independent operator recovery procedure.")
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.service.Err() != nil {
		return "", errors.New("Backup service is stopping.")
	}
	// The backup before a migration runs even so: an older schema may not
	// take the receipt, which is written once the migration is done.
	if b.state.PendingSchedule != nil && (actor != "service/system" || schedule != "") {
		return "", errors.New("A backup schedule change is awaiting audit confirmation.")
	}
	planned := b.health(schedule, backupNow())
	if schedule != "" && (b.migrating || !planned.Due) {
		return "", nil
	}
	if b.active {
		return "", errors.New("A backup job is already running.")
	}
	if q.Target == "s3" && b.s3 == nil {
		return "", errors.New("S3 is not configured.")
	}
	switch q.Action {
	case "backup":
		if q.Target != "local" && q.Target != "s3" {
			return "", errors.New("Invalid backup destination.")
		}
	case "test":
		if q.Target != "s3" {
			return "", errors.New("An S3 destination is required.")
		}
	case "probe", "promote":
		if !backupName.MatchString(q.Name) || (q.Target != "local" && q.Target != "s3" && q.Target != "upload") {
			return "", errors.New("Select a backup file.")
		}
		if q.Action == "promote" {
			pr := b.state.Probe
			if !confirmedRestore(q.Confirmation) || pr == nil || pr.Name != q.Name || pr.Target != q.Target || pr.Manifest.Installation == "" || time.Since(pr.At) > time.Hour {
				return "", errors.New("Confirm the restore after a successful, recent test of this backup.")
			}
		}
	case "restore":
		// Verification and takeover in one job, for the operator on the host
		// only. It also admits an archive of another installation, so that a
		// rebuilt host can take over its backup.
		if actor != operatorActor {
			return "", errors.New("Unknown job.")
		}
		if !backupName.MatchString(q.Name) || (q.Target != "local" && q.Target != "s3") {
			return "", errors.New("Select a backup file.")
		}
		if !confirmedRestore(q.Confirmation) {
			return "", errors.New("restore needs the confirmation word")
		}
	default:
		return "", errors.New("Unknown job.")
	}
	if q.Action != "test" && !b.haveKey() {
		return "", errBackupKeyMissing
	}
	// An unconfirmed restore is settled before another one starts.
	if q.Action == "promote" || q.Action == "restore" {
		if _, err := os.Stat(filepath.Join(b.storageRoot(), ".swap.json")); err == nil {
			return "", errEarlierRestorePending
		}
	}
	if err := b.audit(actor, "Gestartet "+q.Action, q.Target); err != nil {
		return "", errors.New("Could not audit the backup job.")
	}
	b.active = true
	now := backupNow()
	key := q.Target
	if q.Action == "probe" {
		key = "probe"
	}
	previous, existed := b.state.Last[key]
	attempt := backupAttempt{afterFailure: q.Action == "backup" && previous.Outcome == "failed"}
	if q.Action == "backup" || q.Action == "probe" {
		h := previous
		h.LastAttempt = &now
		h.Outcome = "running"
		if q.Action == "backup" && schedule != "" {
			h.scheduledStart(planned.RetryAt == nil)
			attempt.scheduled, attempt.retry = true, h.Tries-1
		}
		b.state.Last[key] = h
	}
	tested := maps.Clone(b.state.Tests)
	if q.Action == "probe" {
		b.noteTest(q.Target, "running", now)
	}
	if err := b.persist(); errors.Is(err, errBackupStatePublished) {
		log.Print("Backup start record published with uncertain directory durability")
	} else if err != nil {
		b.active = false
		b.state.Tests = tested
		if existed {
			b.state.Last[key] = previous
		} else {
			delete(b.state.Last, key)
		}
		return "", errors.New("Could not save the job status.")
	}
	prev := b.state.Probe
	b.promoting = q.Action == "promote" || q.Action == "restore"
	retention := b.state.Schedules[q.Target]
	job := rand.Text()
	b.running = job
	b.jobs.Go(func() { b.run(q, actor, key, job, retention, attempt, prev) })
	return job, nil
}

// backupAttempt says what a backup job follows.
type backupAttempt struct {
	scheduled bool
	// retry is which repeat of a scheduled backup it is, 0 for the regular run.
	retry int
	// afterFailure: the last run to this destination failed, and was told.
	afterFailure bool
}

func (b *backupWorker) run(q backupCommand, actor, key, job string, retention backupSchedule, attempt backupAttempt, pr *backupReceipt) {
	ctx, cancel := context.WithTimeout(b.service, backupJobTimeout)
	defer cancel()
	var made writtenArchive
	// archived: a backup is where it belongs. opened: an archive restored completely.
	archived, opened := false, false
	var receipt *backupReceipt
	result := backupResult{Job: job, Action: q.Action, Target: q.Target, At: time.Now().UTC(), Outcome: "ok", Message: "Abgeschlossen", Actor: actor, Retry: attempt.retry, Name: q.Name}
	do := func() error {
		ctl, err := b.connect(ctx, "postgres")
		if err != nil {
			return err
		}
		defer ctl.Close(ctx)
		var lock bool
		if err = ctl.QueryRow(ctx, "SELECT pg_try_advisory_lock(751036)").Scan(&lock); err != nil || !lock {
			return errors.New("Another backup job is active.")
		}
		switch q.Action {
		case "test":
			ok, e := b.s3.BucketExists(ctx, b.bucket)
			if e != nil || !ok {
				return errors.New("The S3 bucket is unreachable.")
			}
			result.Message = "The S3 bucket is reachable."
			return nil
		case "backup":
			made, err = b.makeArchive(ctx, b.db.Database, q.Target)
			result.Message, result.Name = made.name, made.name
			if errors.Is(err, syscall.ENOSPC) {
				err = errBackupSpace
			}
			if err != nil {
				return err
			}
			archived = true
			return b.prune(ctx, q.Target, retention)
		case "probe", "promote", "restore":
			staged, e := b.stage(ctx, q.Target, q.Name)
			if e != nil {
				return e
			}
			opened = true
			defer func() {
				clean, cancel := context.WithTimeout(context.Background(), time.Minute)
				defer cancel()
				if _, err := ctl.Exec(clean, "DROP DATABASE IF EXISTS "+dbIdent(staged.db)+" WITH (FORCE)"); err != nil {
					log.Print("Failed to remove temporary restore database")
				}
			}()
			if q.Action == "promote" || q.Action == "restore" {
				// A browser restore takes over the file its test verified. An
				// operator restore verified this very file a moment ago.
				if q.Action == "promote" && pr.Hash != staged.hash {
					return errors.New("The file has changed since verification.")
				}
				if err = b.promote(ctx, ctl, staged, result); err != nil {
					return err
				}
				result.Message = restoreComplete
				return nil
			}
			m := staged.manifest
			receipt = &backupReceipt{Target: q.Target, Name: q.Name, Hash: staged.hash, Manifest: m, At: backupNow(), Chains: staged.chains}
			result.Message = fmt.Sprintf("Restore test passed: %d fiscal years, %d entries and %d original documents", m.Years, m.Entries, m.Originals)
			return nil
		}
		return nil
	}
	err := do()
	if err != nil {
		result.Outcome, result.Message = unfinishedJob(err, archived)
	}

	b.mu.Lock()
	defer b.mu.Unlock()
	// A live swap journaled its effective schedule receipts (recoverSwap);
	// deliver them now instead of at the next tick.
	if q.Action == "promote" || q.Action == "restore" {
		if deliveryErr := b.deliverEffectiveSchedules(b.service); deliveryErr != nil {
			log.Print("The effective backup schedules are not recorded yet; the worker retries")
		}
	}
	at := backupNow()
	previous := b.state.Last[key]
	var again *time.Time
	if q.Action == "backup" || q.Action == "probe" {
		h := b.state.Last[key]
		h.Outcome = result.Outcome
		if result.Outcome == "ok" || archived {
			h.LastSuccess = &at
			h.Tries, h.RetryAt = 0, nil
			// It holds what is new, also where its record cannot be saved below.
			if archived {
				h.Saved, h.Upload = made.saved, made.upload
				delete(b.entered, key)
			}
		} else if attempt.scheduled {
			h.planRetry(b.state.Schedules[key], at, err)
			again = h.RetryAt
		}
		b.state.Last[key] = h
	}
	if opened {
		b.noteTest(q.Target, "ok", at)
	} else if q.Action == "probe" && b.service.Err() == nil {
		b.noteTest(q.Target, "failed", at)
	}
	if q.Action == "probe" {
		b.state.Probe = receipt
	}
	if (q.Action == "promote" || q.Action == "restore") && result.Outcome == "ok" {
		b.state.Probe = nil
	}
	b.noteResult(result)
	err = b.persist()
	if err == nil && archived {
		err = b.recordArchive(actor, made.digest)
	}
	if err != nil {
		log.Print("Could not record backup job completion")
		// How a restore ended was saved before its journal went (recordRestore).
		if archived || result.Outcome == "ok" && q.Action != "promote" && q.Action != "restore" {
			result.Outcome = "warning"
			result.Message = "Job completed but its completion record could not be saved."
			b.noteResult(result)
			if q.Action == "backup" || q.Action == "probe" {
				h := b.state.Last[key]
				h.Outcome, h.LastSuccess, h.Upload = result.Outcome, previous.LastSuccess, previous.Upload
				b.state.Last[key] = h
			}
			if retry := b.persist(); retry != nil {
				log.Print("Could not persist backup status warning")
			}
		}
	}
	b.auditResult(result)
	b.alertResult(result, attempt.afterFailure, again)
	if q.Action == "backup" && result.Outcome != "failed" && b.beat != nil {
		beat := b.beat
		b.jobs.Go(func() {
			if err := beat.ping(); err != nil {
				log.Printf("Backup heartbeat not delivered: %v", err)
			}
		})
	}
	b.active, b.running = false, ""
	b.promoting = false
}

const (
	restoreComplete    = "Restore complete. Sign in again."
	restoreNotSwitched = "The restore did not take effect. The previous database is still in use."
)

// noteResult writes a job's result into the history, in place of an earlier one
// of the same job. Call under mu.
func (b *backupWorker) noteResult(result backupResult) {
	at := slices.IndexFunc(b.state.Recent, func(r backupResult) bool { return r.Job != "" && r.Job == result.Job })
	if at >= 0 {
		b.state.Recent[at] = result
		return
	}
	b.state.Recent = append([]backupResult{result}, b.state.Recent...)
	if len(b.state.Recent) > 100 {
		b.state.Recent = b.state.Recent[:100]
	}
}

// recordRestore writes into the history how a restore ended, once it is known
// which database is the live one. What could not be saved is not kept, so that
// recoverSwap still sees what was told before. It takes mu.
func (b *backupWorker) recordRestore(j swapJournal, live bool) (backupResult, error) {
	job := j.Job
	if job.Job == "" {
		return job, nil
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	before := b.state
	// These two are changed where they are.
	before.Recent, before.Tests = slices.Clone(b.state.Recent), maps.Clone(b.state.Tests)
	job.Outcome, job.Message = "failed", restoreNotSwitched
	if live {
		job.Outcome, job.Message = "ok", restoreComplete
		b.state.Probe = nil
		// Before the first seal there is none that the restore could have overtaken,
		// and without the end of the archive's log none is excused.
		switch s := b.state.Seals; {
		case s == nil:
		case j.Moved != "" && j.Moved != s.Installation:
			// The seals made here are about the log of one installation. Another one's begins with a folder of its own, and
			// they stay where they are. The same one's may also come back into a new database, after its own was lost.
			b.state.Seals = nil
		case !j.LogEnd.IsZero():
			b.state.Seals = s.restored(j.LogEnd, j.ended)
		}
	}
	b.noteResult(job)
	// The archive was open in full before the switch began. That is a test passed, also
	// where the worker stopped before the job noted it, unless one was made since.
	if t := b.state.Tests[job.Target]; t.Tried == nil || t.Tried.Before(job.At) {
		b.noteTest(job.Target, "ok", job.At)
	}
	err := b.persist()
	if err != nil {
		b.state = before
	}
	return job, err
}

func (b *backupWorker) auditResult(result backupResult) {
	if err := b.audit(result.Actor, result.Action+" "+result.Outcome, result.Target); err != nil {
		log.Print("Could not record backup audit event")
	}
}

// alertResult tells the alert address, where the operator set one, of a job
// that did not end well. Of a scheduled backup it tells the first failure, with
// the time of the next attempt, and how the repeats ended, not each of them. The
// first success after a failure is told too, whatever started it.
func (b *backupWorker) alertResult(result backupResult, afterFailure bool, again *time.Time) {
	switch {
	case afterFailure && result.Outcome == "ok":
		b.notify(backupCaughtUpAlert(result.Target, backupNow()))
	case result.Outcome == "ok" || result.Retry > 0 && again != nil:
	default:
		title, message := backupAlertText(result.Action, result.Target, result.Outcome, backupNow())
		if result.Outcome == "failed" {
			message += backupRetryNote(result.Retry, again)
		}
		b.notify(title, message)
	}
}

// notify sends a message to the alert address, where the operator set one.
// Counted with the jobs, so a shutdown waits for the message; the send is
// bounded by its client's timeout and not tied to a job's context.
func (b *backupWorker) notify(title, message string) {
	if b.alert == nil {
		return
	}
	alert := b.alert
	b.jobs.Go(func() {
		if err := alert.send(title, message); err != nil {
			log.Printf("Backup alert not delivered: %v", err)
		}
	})
}

// unfinishedJob words a job that ended with an error. It is a warning when the
// job did its main work: a written archive counts although older ones stay, and
// a restore whose databases were, or may have been, switched has not failed.
func unfinishedJob(err error, archived bool) (outcome, message string) {
	switch {
	case archived:
		return "warning", "The backup was written, but older backups could not be removed."
	case errors.Is(err, errRestoreUnconfirmed):
		return "warning", "The restore could not be confirmed. The restored database may already be in use; the worker checks again."
	case errors.Is(err, errRestoredPending):
		return "warning", "Restored database is live. Audit or journal cleanup is pending."
	}
	return "failed", safeBackupError(err)
}

// recordArchive notes a written archive in the database. The job holds mu, so
// a database that does not answer keeps the worker waiting only briefly.
func (b *backupWorker) recordArchive(actor, digest string) error {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	c, err := b.connect(ctx, b.db.Database)
	if err != nil {
		return err
	}
	defer c.Close(ctx)
	return pgx.BeginFunc(ctx, c, func(tx pgx.Tx) error {
		if err := setAuditActor(ctx, tx, actor); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, "INSERT INTO backup_history(digest) VALUES($1)", digest)
		return err
	})
}

func safeBackupError(err error) string {
	// Keep connection strings, object paths, PostgreSQL details and credentials out of logs/UI.
	for _, message := range []string{
		errBackupUnreadable.Error(), errBackupTooLarge.Error(), errBackupSpace.Error(), "Migration verification mismatch.",
		"Schema version mismatch. Test the restore with a matching BONFIRE version.", "The checksums or financial records differ from the backup manifest.",
		"This backup belongs to another installation or uses a legacy format. Restore is blocked.", "The file has changed since verification.",
		"The S3 bucket is unreachable.", errUploadDiffers.Error(), "Legacy archive unreadable or larger than 128 MiB. Use the external restore procedure.",
		"pg_dump failed", "pg_restore failed", "Another backup job is active.",
		errEarlierRestorePending.Error(),
	} {
		if err.Error() == message {
			return err.Error()
		}
	}
	return "Backup job failed. Check the connection, encryption key and free disk space."
}

// swapPending says that the switch of a restore is not settled yet. Only a missing
// journal means there is nothing to finish; any other error reaches recoverSwap,
// which reports it.
func (b *backupWorker) swapPending() bool {
	_, err := os.Stat(filepath.Join(b.storageRoot(), ".swap.json"))
	return !os.IsNotExist(err)
}

// retryPendingSwap finishes a swap journal that a committed promotion could
// not complete (adoption or the restore receipt failed), so a running worker
// catches up without a restart. It runs outside mu, which adoption takes,
// and not while a job runs; recoverSwap takes the recovery lock itself.
func (b *backupWorker) retryPendingSwap() {
	if !b.swapPending() {
		return
	}
	// Reserve the job slot like a job does, so a command meanwhile is refused
	// at once instead of being accepted and then failing on the recovery
	// lock. mu is not held during recovery, because adoption takes it.
	b.mu.Lock()
	if b.active {
		b.mu.Unlock()
		return
	}
	b.active = true
	b.mu.Unlock()
	defer func() {
		b.mu.Lock()
		b.active = false
		b.mu.Unlock()
	}()
	ctx, cancel := context.WithTimeout(b.service, 30*time.Second)
	defer cancel()
	c, err := b.connect(ctx, "postgres")
	if err != nil {
		return
	}
	defer c.Close(ctx)
	if err = b.recoverSwap(ctx, c); err != nil {
		log.Print("The journal of a completed restore is still pending; the worker retries")
	}
}

// migrateAtStart brings the live database to this build's schema once the
// worker serves, after an interrupted restore has been recovered. Until it
// succeeds it retries, and status, backups and restores stay available, so a
// failed migration can still be repaired from an archive.
func (b *backupWorker) migrateAtStart() {
	delay := 5 * time.Second
	for {
		err := b.migrateOnce()
		if err == nil {
			log.Print("The database is at this version's schema.")
			return
		}
		log.Printf("The database migration did not complete, next attempt in %s: %s", delay, migrationLogError(err))
		select {
		case <-b.service.Done():
			return
		case <-time.After(delay):
		}
		delay = min(2*delay, time.Minute)
	}
}

// migrationLogError keeps what PostgreSQL reports, which can quote stored
// values, out of the worker's log, as safeBackupError does for jobs; the code
// still says what went wrong. The migration's own messages name the setting
// to fix and stay readable.
func migrationLogError(err error) string {
	var refused *pgconn.PgError
	var unreachable *pgconn.ConnectError
	switch {
	case errors.As(err, &refused):
		return "PostgreSQL refused a migration step (SQLSTATE " + refused.Code + ")."
	case errors.As(err, &unreachable):
		return "The maintenance database is unreachable."
	}
	return err.Error()
}

// migrateOnce runs the migration as a job, so that no backup or restore
// overlaps it.
func (b *backupWorker) migrateOnce() error {
	b.mu.Lock()
	b.migrating = true
	b.mu.Unlock()
	defer func() {
		b.mu.Lock()
		b.migrating = false
		b.mu.Unlock()
	}()
	// An update that changes the schema of an existing database is preceded
	// by a backup of it, as the operator guide asks; one that changes
	// nothing, or a first start, needs none.
	if err := b.backupBeforeMigration(); err != nil {
		return err
	}
	b.mu.Lock()
	if b.active {
		b.mu.Unlock()
		return errors.New("a backup job is running")
	}
	b.active = true
	b.mu.Unlock()
	ctx, cancel := context.WithTimeout(b.service, 15*time.Minute)
	defer cancel()
	err := func() error {
		db, err := pgxpool.New(ctx, os.Getenv("DATABASE_URL"))
		if err != nil {
			return errors.New("Invalid database configuration.")
		}
		defer db.Close()
		return migrateDatabase(ctx, db)
	}()
	b.mu.Lock()
	b.active = false
	b.ready.Store(err == nil)
	b.mu.Unlock()
	return err
}

// migrationsPending says whether the database already holds books at an
// older schema than this build's, and which schema the migration reaches. A
// new, empty database has nothing to save.
func (b *backupWorker) migrationsPending(ctx context.Context) (bool, int, error) {
	files, err := migrations.ReadDir(".")
	if err != nil {
		return false, 0, err
	}
	c, err := b.connect(ctx, b.db.Database)
	if err != nil {
		return false, 0, err
	}
	defer c.Close(ctx)
	// A table that does not exist cannot be named even in a branch never
	// taken, so the first start of a new database is asked about first.
	var exists bool
	var version int
	if err = c.QueryRow(ctx, "SELECT to_regclass('migrations') IS NOT NULL").Scan(&exists); err == nil && exists {
		err = c.QueryRow(ctx, "SELECT coalesce(max(version),0) FROM migrations").Scan(&version)
	}
	if err != nil {
		return false, 0, errors.New("The schema version could not be read from the database.")
	}
	// The backup format reads the installation's lineage, which schema 18
	// added, and a restore test takes schema 21 or newer: an older database
	// is migrated without a backup before it, as before this backup existed.
	if version > 0 && version < 21 {
		log.Print("The database predates the backup format; it is migrated without a backup before it.")
		return false, 0, nil
	}
	return version > 0 && version < len(files), len(files), nil
}

// externalBackupFor: the operator states with BONFIRE_EXTERNAL_BACKUP_SCHEMA
// that a backup made and checked outside the worker covers the migration to
// this schema, for a database whose dump exceeds what an archive holds. The
// statement names the schema reached, so it covers that one update and no
// later one.
func externalBackupFor(get func(string) string, target int) bool {
	// Read as a number, as the start check reads it: 062 names schema 62.
	named, err := strconv.Atoi(strings.TrimSpace(get("BONFIRE_EXTERNAL_BACKUP_SCHEMA")))
	return target > 0 && err == nil && named == target
}

// backupBeforeMigration runs a local backup and waits for its result. A
// failed backup stops the migration: the worker retries both, and the
// failure alert reaches the operator like any other failed backup.
func (b *backupWorker) backupBeforeMigration() error {
	if b.premigrated {
		return nil
	}
	ctx, cancel := context.WithTimeout(b.service, time.Minute)
	pending, target, err := b.migrationsPending(ctx)
	cancel()
	if err != nil || !pending {
		return err
	}
	if raw := strings.TrimSpace(os.Getenv("BONFIRE_EXTERNAL_BACKUP_SCHEMA")); raw != "" && !externalBackupFor(os.Getenv, target) {
		log.Printf("BONFIRE_EXTERNAL_BACKUP_SCHEMA names another schema than %d, the one this update migrates to; the worker backs up the database itself.", target)
	}
	if externalBackupFor(os.Getenv, target) {
		log.Printf("BONFIRE_EXTERNAL_BACKUP_SCHEMA confirms a backup made outside the worker; the database is migrated to schema %d without one of its own.", target)
		b.premigrated = true
		return nil
	}
	job := b.premigrationJob
	if job == "" {
		if job, err = b.startIfDue(backupCommand{Action: "backup", Target: "local"}, "service/system", ""); err != nil {
			return fmt.Errorf("The backup before the migration did not start: %w", err)
		}
		b.premigrationJob = job
		log.Printf("Backing up the database before its migration to schema %d.", target)
	}
	return b.awaitPremigration(job)
}

// awaitPremigration waits for the backup before the migration to record its
// outcome. The job ends on its own, within its time limit; the migration
// waits for as long as it runs, and only a stop of the service ends the wait.
func (b *backupWorker) awaitPremigration(job string) error {
	started, report := time.Now(), 10*time.Minute
	for {
		b.mu.Lock()
		var outcome string
		for _, r := range b.state.Recent {
			if r.Job == job {
				outcome = r.Outcome
				break
			}
		}
		// A job records its outcome as it ends, under the same lock; a job
		// started since does not hold this one back.
		done := outcome != ""
		b.mu.Unlock()
		if done {
			b.premigrationJob = ""
			// A warning means the archive was written, but its record was not
			// or older archives could not be removed.
			if outcome == "failed" {
				return errors.New("The backup before the migration did not succeed; the migration waits.")
			}
			b.premigrated = true
			return nil
		}
		select {
		case <-b.service.Done():
			return errors.New("The service stopped before the backup before the migration ended; the migration waits.")
		case <-time.After(time.Second):
		}
		if waited := time.Since(started); waited >= report {
			log.Printf("The migration still waits for the backup before it, after %s.", waited.Round(time.Minute))
			report += 10 * time.Minute
		}
	}
}

// Read under mu. A long-running local job must not repeatedly jump ahead of
// an off-site copy or rehearsal whose scheduled time is earlier.
func (b *backupWorker) dueTargets(now time.Time) []string {
	if b.active {
		return nil
	}
	var due []string
	next := make(map[string]time.Time)
	for _, target := range []string{"local", "s3", "probe"} {
		h := b.health(target, now)
		if h.Due {
			due = append(due, target)
			next[target] = *h.Next
		}
	}
	sort.SliceStable(due, func(i, j int) bool { return next[due[i]].Before(next[due[j]]) })
	return due
}

func (b *backupWorker) tick() {
	b.retryPendingSwap()
	b.readHistory(backupNow())
	b.readEntered(backupNow())
	// Before a job that is due and would hold it back: backups may follow each other without a pause.
	b.mu.Lock()
	b.sealDue(backupNow())
	b.mu.Unlock()
	b.startDue()
	// After the start of what is due, which is late no longer.
	b.mu.Lock()
	defer b.mu.Unlock()
	b.lookAtSpace(backupNow())
	b.remind(backupNow())
}

// startDue starts the job that is due first.
func (b *backupWorker) startDue() {
	b.mu.Lock()
	b.tellKey()
	err := b.deliverScheduleAudit(b.service)
	due := b.dueTargets(backupNow())
	b.mu.Unlock()
	if err != nil {
		log.Print("Backup schedule audit delivery is pending")
		return
	}
	for _, target := range due {
		q := backupCommand{Action: "backup", Target: target}
		if target == "probe" {
			if q = b.scheduledTest(); q.Name == "" {
				continue
			}
		}
		if job, err := b.startIfDue(q, "service/system", target); err == nil && job != "" {
			return
		}
	}
}

func (b *backupWorker) scheduleMetrics(w http.ResponseWriter, _ *http.Request) {
	now := backupNow()
	var out strings.Builder
	b.mu.Lock()
	for _, target := range []string{"local", "s3", "probe"} {
		s := b.state.Schedules[target]
		// A persisted S3 schedule must keep alerting if its credentials disappear.
		if s.Cron == "" || target == "probe" && operatorBackupsOnly() {
			continue
		}
		h := b.last(target)
		var success int64
		if h.LastSuccess != nil {
			success = h.LastSuccess.Unix()
		}
		fmt.Fprintf(&out, "bonfire_backup_last_success_timestamp_seconds{target=%q} %d\n", target, success)
		deadline := successDeadline(s, h)
		if deadline.IsZero() {
			// A persisted schedule may be invalid or have no future occurrence.
			fmt.Fprintf(&out, "bonfire_backup_schedule_invalid{target=%q} 1\n", target)
			continue
		}
		fmt.Fprintf(&out, "bonfire_backup_overdue_seconds{target=%q} %d\n", target, max(int64(0), now.Unix()-deadline.Unix()))
	}
	// The other tests are watched by their schedule; it does not tell whether the
	// copy in S3 had its turn.
	if _, due := b.offsiteTestDue(); !due.IsZero() {
		var passed int64
		if at := b.state.Tests["s3"].Passed; at != nil {
			passed = at.Unix()
		}
		fmt.Fprintf(&out, "bonfire_backup_test_success_timestamp_seconds{target=\"s3\"} %d\n", passed)
		fmt.Fprintf(&out, "bonfire_backup_test_overdue_seconds{target=\"s3\"} %d\n", max(int64(0), now.Unix()-due.Unix()))
	}
	if s := b.state.Seals; b.s3 != nil && s != nil {
		broken := 0
		if b.sealBroken() {
			broken = 1
		}
		fmt.Fprintf(&out, "bonfire_audit_seal_timestamp_seconds %d\nbonfire_audit_seal_broken %d\n", s.last().Unix(), broken)
	}
	b.mu.Unlock()
	w.Header().Set("Content-Type", "text/plain; version=0.0.4; charset=utf-8")
	_, _ = io.WriteString(w, out.String())
}

func (b *backupWorker) download(w http.ResponseWriter, r *http.Request) {
	target, name := r.URL.Query().Get("target"), r.URL.Query().Get("name")
	file, err := b.openArchive(r.Context(), target, name)
	if err != nil {
		http.Error(w, "File unavailable.", 404)
		return
	}
	defer file.Close()
	if err = b.audit(r.Header.Get("X-Bonfire-Actor"), "Download", target); err != nil {
		http.Error(w, "Could not write the audit record.", 503)
		return
	}
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=%q", name))
	if _, err := io.Copy(w, file); err != nil {
		panic(http.ErrAbortHandler)
	}
}

func (b *backupWorker) upload(w http.ResponseWriter, r *http.Request) {
	if operatorBackupsOnly() {
		http.Error(w, "Use the independent operator recovery procedure.", http.StatusForbidden)
		return
	}
	if !b.uploadSlot.TryLock() {
		http.Error(w, "Another backup upload is in progress.", http.StatusConflict)
		return
	}
	defer b.uploadSlot.Unlock()
	length := r.ContentLength
	if length < 0 || length > backupUploadLimit() {
		http.Error(w, "Send an archive with a valid length within the configured limit.", http.StatusRequestEntityTooLarge)
		return
	}
	if length < 36 {
		badBackup(w, "The upload is incomplete.")
		return
	}
	if err := backupUploadDeadline(w); err != nil {
		http.Error(w, "Cannot initialize backup upload.", http.StatusInternalServerError)
		return
	}
	// A running job refuses the archive before it travels, and again once it is
	// here, since a job may have started meanwhile.
	b.mu.Lock()
	active := b.active
	b.mu.Unlock()
	if active {
		http.Error(w, "A job is in progress.", http.StatusConflict)
		return
	}
	dir := filepath.Join(b.storageRoot(), "uploads")
	if err := os.MkdirAll(dir, 0700); err != nil {
		http.Error(w, "Upload storage is unavailable.", 503)
		return
	}
	if capacity := diskCapacity(dir); capacity != nil && capacity["free"] < uint64(length)+storageReserve {
		http.Error(w, "Insufficient space for this archive and the storage reserve.", http.StatusInsufficientStorage)
		return
	}
	tmp, err := os.CreateTemp(dir, ".upload-")
	if err != nil {
		http.Error(w, "Upload storage is unavailable.", 503)
		return
	}
	defer os.Remove(tmp.Name())
	size, err := io.Copy(tmp, http.MaxBytesReader(w, r.Body, length))
	if err != nil || size != length {
		_ = tmp.Close()
		badBackup(w, "The upload is incomplete or too large.")
		return
	}
	if err = errors.Join(tmp.Sync(), tmp.Close()); err != nil {
		http.Error(w, "The upload could not be saved.", http.StatusServiceUnavailable)
		return
	}
	// One uploaded candidate at a time; its random name and receipt bind the later takeover.
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.active {
		http.Error(w, "A job is in progress.", 409)
		return
	}
	name := "bonfire-" + backupNow().Format(archiveTime) + "-" + uuid() + ".dump.enc"
	if err = b.audit(r.Header.Get("X-Bonfire-Actor"), "Datei zur Probe hochgeladen", "upload"); err != nil {
		http.Error(w, "Could not write the audit record.", 503)
		return
	}
	if err = os.Rename(tmp.Name(), filepath.Join(dir, name)); err != nil {
		http.Error(w, "The upload could not be saved.", 503)
		return
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		log.Print("Failed to look for superseded backup uploads")
	}
	for _, e := range entries {
		if e.Name() != name && backupName.MatchString(e.Name()) {
			if err := os.Remove(filepath.Join(dir, e.Name())); err != nil {
				log.Print("Failed to remove superseded backup upload")
			}
		}
	}
	writeBackupJSON(w, map[string]string{"name": name})
}

func runBackupWorker() error {
	if err := checkSettings(os.Getenv, true); err != nil {
		return err
	}
	cfg, err := pgx.ParseConfig(os.Getenv("DATABASE_URL"))
	if err != nil {
		return errors.New("Invalid database configuration.")
	}
	// Decide the tools' connection settings once, at start, from the same
	// state pgx used for the worker's connection, and refuse to start when
	// the tools could not apply them in the same way.
	toolTLS, err := backupToolEnv(cfg, os.Getenv("DATABASE_URL"), clientCertDir(), os.Getenv, environmentNames())
	if err != nil {
		return err
	}
	toolTLS, pinDir, err := pinBackupRoot(cfg, toolTLS, backupHome)
	if err != nil {
		return err
	}
	if pinDir != "" {
		defer func() {
			if err := os.RemoveAll(pinDir); err != nil { // #nosec G703 -- the directory os.MkdirTemp created under backupHome for this run
				log.Print("Could not remove the backup worker's pinned root certificate")
			}
		}()
	}
	service, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	b := &backupWorker{db: cfg, service: service, toolTLS: toolTLS}
	// checkSettings has refused a wrong alert setting already.
	b.alert, _ = backupAlertFrom(os.Getenv)
	b.beat, _ = backupHeartbeatFrom(os.Getenv)
	b.s3, b.bucket, b.prefix, err = newS3()
	if err != nil {
		return errors.New("Invalid S3 configuration.")
	}
	raw, err := os.ReadFile(filepath.Join(b.storageRoot(), "state.json"))
	if err == nil {
		if err = json.Unmarshal(raw, &b.state); err != nil {
			return errors.New("Could not read the status file.")
		}
	} else if !os.IsNotExist(err) {
		return err
	}
	if b.state.Schedules == nil {
		b.state.Schedules = map[string]backupSchedule{}
	}
	if b.state.Last == nil {
		b.state.Last = map[string]backupHealth{}
	}
	b.heldUntil = backupNow()
	var interrupted []string
	for _, target := range []string{"local", "s3", "probe"} {
		if _, ok := b.state.Schedules[target]; !ok {
			b.state.Schedules[target] = backupSchedule{Days: 30, Since: backupNow()}
		}
		h := b.state.Last[target]
		if h.Outcome == "running" {
			h.Outcome = "failed"
			if b.wroteArchive(target, h.LastAttempt) {
				h.Tries, h.RetryAt = 0, nil
			}
			h.resumeRetry(b.state.Schedules[target], backupNow())
			b.state.Last[target] = h
			interrupted = append(interrupted, target)
		}
	}
	b.seedTests(backupNow())
	// Reported, and the sends ended, before anything below can fail or save
	// the failure: the next start no longer sees a saved job as interrupted.
	// A start that fails before saving reports it again.
	b.alertInterrupted(interrupted)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	c, err := b.connect(ctx, "postgres")
	if err != nil {
		return errors.New("The maintenance database is unreachable.")
	}
	// The recovery lock, held until the connection closes, keeps jobs away.
	if err = b.recoverSwap(ctx, c); err == nil {
		b.removeUnfinished()
	}
	if err = errors.Join(err, c.Close(ctx)); err != nil {
		return errors.New("Check the backup journal for an incomplete restore.")
	}
	// Before the state is saved, which is what a later start knows this one by.
	if err = b.loadKey(ctx); err != nil {
		return err
	}
	directory, err := os.Open(b.keyRoot())
	if err != nil {
		return err
	}
	if err = errors.Join(directory.Sync(), directory.Close()); err != nil {
		return err
	}
	if err = b.persist(); err != nil {
		return err
	}
	if err = b.deliverScheduleAudit(ctx); err != nil {
		log.Print("Backup schedule audit delivery is pending")
	}
	sock := "/run/bonfire-backup/worker.sock"
	if err := os.Remove(sock); err != nil && !os.IsNotExist(err) {
		return err
	}
	listener, err := net.Listen("unix", sock)
	if err != nil {
		return err
	}
	defer listener.Close()
	if err = os.Chmod(sock, 0600); err != nil {
		return err
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /{$}", b.status)
	mux.HandleFunc("GET /ready", b.readiness)
	mux.HandleFunc("POST /{$}", b.command)
	mux.HandleFunc("GET /file", b.download)
	mux.HandleFunc("POST /upload", b.upload)
	server := &http.Server{Handler: mux, ReadHeaderTimeout: 10 * time.Second, IdleTimeout: 60 * time.Second}
	if address := os.Getenv("BONFIRE_METRICS_ADDRESS"); address != "" {
		metricsListener, err := net.Listen("tcp", address)
		if err != nil {
			return err
		}
		metricsMux := http.NewServeMux()
		metricsMux.HandleFunc("GET /metrics", b.scheduleMetrics)
		metrics := &http.Server{Handler: metricsMux, ReadHeaderTimeout: 5 * time.Second, WriteTimeout: 10 * time.Second, IdleTimeout: 30 * time.Second}
		defer metrics.Close()
		go func() {
			if err := metrics.Serve(metricsListener); !errors.Is(err, http.ErrServerClosed) {
				log.Print("Backup metrics listener failed")
				stop()
			}
		}()
	}
	drained := make(chan struct{})
	go func() {
		defer close(drained)
		timer := time.NewTicker(30 * time.Second)
		defer timer.Stop()
		for {
			select {
			case <-timer.C:
				b.tick()
			case <-service.Done():
				ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
				defer cancel()
				if err := server.Shutdown(ctx); err != nil {
					log.Print("Backup HTTP shutdown timed out")
				}
				return
			}
		}
	}()
	b.mu.Lock()
	b.lookAtSpace(backupNow())
	b.mu.Unlock()
	b.jobs.Go(b.migrateAtStart)
	err = server.Serve(listener)
	stop()
	<-drained
	// Synchronize with any submission that passed the stopping check before cancellation.
	b.mu.Lock()
	//lint:ignore SA2001 the empty section is the barrier: a submission holding the lock adds its job before Wait.
	b.mu.Unlock()
	b.jobs.Wait()
	if errors.Is(err, http.ErrServerClosed) {
		return nil
	}
	return err
}
