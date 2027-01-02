package main

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"fmt"
	"log"
	"net/http"
	"slices"
	"time"
)

// What an installation needs besides backups that end well: a copy of their key
// that fits, room for the next ones, and a run in the first place. The worker
// judges all three; the pages show what it says, and the alert address, where
// the operator set one, hears of the last two.

// keyCopyEvery is how long a check of the copy counts.
const keyCopyEvery = 180 * 24 * time.Hour

var errOtherKeyCopy = errors.New("This file is not the key in use. It does not open the backups made now.")

// backupKeyCopy is the last check of the operator's own copy. Print names the
// key it was, as its SHA-256: a copy of an earlier key counts no longer.
type backupKeyCopy struct {
	At    time.Time `json:"at"`
	Actor string    `json:"actor"`
	Print string    `json:"print"`
}

func keyPrint(key []byte) string {
	sum := sha256.Sum256(key)
	return hex.EncodeToString(sum[:])
}

// keyCopyStatus is what the pages learn of the check. It is due once there are
// backups for the key to open; while the key itself is missing, that comes
// first. Call under mu.
func (b *backupWorker) keyCopyStatus(now time.Time) map[string]any {
	status := map[string]any{"due": false}
	copied := b.state.KeyCopy
	fits := copied != nil && len(b.key) > 0 && copied.Print == keyPrint(b.key)
	if fits {
		status["at"], status["actor"], status["next"] = copied.At, copied.Actor, copied.At.Add(keyCopyEvery)
	}
	written := b.state.Last["local"].LastSuccess != nil || b.state.Last["s3"].LastSuccess != nil
	status["due"] = written && !b.keyMissing && (!fits || now.Sub(copied.At) > keyCopyEvery)
	return status
}

// checkKeyCopy records that the operator's copy is the key in use. The browser
// sends the SHA-256 of the file, never the key. Call under mu.
func (b *backupWorker) checkKeyCopy(print, actor string) (int, error) {
	if !b.haveKey() {
		return http.StatusUnprocessableEntity, errBackupKeyMissing
	}
	if subtle.ConstantTimeCompare([]byte(print), []byte(keyPrint(b.key))) != 1 {
		return http.StatusUnprocessableEntity, errOtherKeyCopy
	}
	if err := b.audit(actor, "Schlüsselkopie geprüft", "local"); err != nil {
		return http.StatusServiceUnavailable, errors.New("Could not write the audit record.")
	}
	before := b.state.KeyCopy
	b.state.KeyCopy = &backupKeyCopy{At: backupNow(), Actor: actor, Print: print}
	if err := b.persist(); err != nil && !errors.Is(err, errBackupStatePublished) {
		b.state.KeyCopy = before
		return http.StatusServiceUnavailable, errors.New("Could not save the check of the key copy.")
	}
	return http.StatusOK, nil
}

// A backup the schedule started and that failed is tried again after each of
// these waits, counted from the end of the attempt before. A regular run that
// comes first takes its place and starts anew.
var backupRetryWaits = []time.Duration{15 * time.Minute, time.Hour, 3 * time.Hour}

// scheduledStart counts the attempts of one regular run.
func (h *backupHealth) scheduledStart(regular bool) {
	if regular {
		h.Tries = 0
	}
	h.Tries++
	h.RetryAt = nil
}

// planRetry sets the next attempt after a scheduled one failed, unless a regular
// run comes first or the schedule changed since. An archive that does not fit
// into its format or on its disk needs a person.
func (h *backupHealth) planRetry(s backupSchedule, at time.Time, cause error) {
	tries := h.Tries
	h.Tries, h.RetryAt = len(backupRetryWaits)+1, nil
	if tries < 1 || tries > len(backupRetryWaits) || errors.Is(cause, errBackupTooLarge) || errors.Is(cause, errBackupSpace) {
		return
	}
	if s.Cron == "" || h.LastAttempt == nil || !h.LastAttempt.After(s.Since) {
		return
	}
	next := at.Add(backupRetryWaits[tries-1])
	if regular := regularRun(s, *h); regular.IsZero() || next.Before(regular) {
		h.Tries, h.RetryAt = tries, &next
	}
}

// wroteArchive says whether a target holds an archive from the start of a job on:
// a worker stopped right after writing it leaves the job marked as running.
func (b *backupWorker) wroteArchive(target string, start *time.Time) bool {
	if start == nil || target == "probe" || target == "s3" && b.s3 == nil {
		return false
	}
	ctx, cancel := context.WithTimeout(b.service, 10*time.Second)
	defer cancel()
	files, err := b.listFiles(ctx, target)
	return err == nil && len(files) > 0 && files[0].At.After(*start)
}

// resumeRetry plans the attempt after one that a stopped worker left running. A
// run by hand leaves a planned attempt as it is and has none of its own.
func (h *backupHealth) resumeRetry(s backupSchedule, at time.Time) {
	if h.Tries >= 1 && h.RetryAt == nil {
		h.planRetry(s, at, nil)
	}
}

// regularRun is the first run of a schedule after its start and its last
// attempt; zero for a schedule without a valid future run.
func regularRun(s backupSchedule, h backupHealth) time.Time {
	since := s.Since
	if h.LastAttempt != nil && h.LastAttempt.After(since) {
		since = *h.LastAttempt
	}
	cron, err := parseBackupCron(s.Cron)
	if err != nil {
		return time.Time{}
	}
	return cron.Next(since.In(time.Local))
}

// spaceHorizon is how far ahead a full disk is told.
const spaceHorizon = 30 * 24 * time.Hour

// forecastRuns bounds the forecast, enough for a run every five minutes, and
// forecastSteps the one of archives kept in steps, enough for a run every three
// quarters of an hour. More frequent ones are foreseen for a shorter time.
const (
	forecastRuns  = 10000
	forecastSteps = 1000
)

// spareArchives is how many more must fit where no schedule says when they come.
const spareArchives = 3

// backupSpace is the room on the volume of the archives.
type backupSpace struct {
	Free  uint64 `json:"free"`
	Total uint64 `json:"total"`
	// Low: the room ends within spaceHorizon, on Full where a schedule tells
	// when, or for fewer than spareArchives.
	Low  bool       `json:"low"`
	Full *time.Time `json:"full,omitempty"`
}

// forecastSpace follows the local schedule: each run needs room for one archive
// like the newest and then removes those past their retention. After bookings,
// as many as in the last week are taken to come, one a day at least. What else
// fills the disk is not foreseen; it shows in the free space of the next look.
func forecastSpace(free, total uint64, files []backupFile, s backupSchedule, now time.Time) *backupSpace {
	space := &backupSpace{Free: free, Total: total}
	left, size := int64(min(free, 1<<62))-storageReserve-spaceStep, int64(0) // #nosec G115 -- bounded by min.
	if len(files) > 0 {
		size = files[0].Bytes
	}
	schedule, err := parseBackupCron(s.Cron)
	if s.Cron == "" || err != nil {
		space.Low = left < spareArchives*size
		return space
	}
	if left < 0 {
		space.Low, space.Full = true, &now
		return space
	}
	if size <= 0 {
		return space
	}
	// Oldest first, as the retention takes them.
	kept := slices.Clone(files)
	slices.Reverse(kept)
	runs, next := forecastRuns, schedule.Next
	if s.Steps {
		runs = forecastSteps
	}
	if s.Bookings {
		const week = 7 * 24 * time.Hour
		lately := 0
		for _, f := range files {
			if now.Sub(f.made()) < week {
				lately++
			}
		}
		next = func(at time.Time) time.Time { return at.Add(week / time.Duration(max(lately, 7))) }
	}
	at := now.In(time.Local)
	for range runs {
		if at = next(at); at.IsZero() || at.Sub(now) > spaceHorizon {
			return space
		}
		if left < size {
			full := at.UTC()
			space.Low, space.Full = true, &full
			return space
		}
		left -= size
		var gone []backupFile
		kept, gone = s.retain(append(kept, backupFile{Bytes: size, At: at}), at)
		for _, f := range gone {
			left += f.Bytes
		}
	}
	return space
}

// lookAtSpace measures the volume between two jobs, whose archives come and go.
// Call under mu, which keeps the next one from starting meanwhile.
func (b *backupWorker) lookAtSpace(now time.Time) {
	if b.active {
		return
	}
	room := diskCapacity(b.storageRoot())
	files, err := b.listFiles(b.service, "local")
	b.space = nil
	if room != nil && err == nil {
		b.space = forecastSpace(room["free"], room["total"], files, b.state.Schedules["local"], now)
	}
}

// unprotectedAfter is how old the last backup may be where nothing plans the next.
const unprotectedAfter = 7 * 24 * time.Hour

// unprotected: no schedule makes backups, and none was made for a week, by the
// worker or by the host's own scripts, which the database lists too. A new
// installation has that week too, a schedule just switched off a day. While the
// database did not say what it lists, nothing is claimed. Call under mu.
func (b *backupWorker) unprotected(now time.Time) bool {
	if !b.historyRead {
		return false
	}
	last, begun := b.lastListed, now
	for _, target := range []string{"local", "s3"} {
		s := b.state.Schedules[target]
		if s.Cron != "" || now.Sub(s.Since) < 24*time.Hour {
			return false
		}
		if s.Since.Before(begun) {
			begun = s.Since
		}
		if done := b.state.Last[target].LastSuccess; done != nil && done.After(last) {
			last = *done
		}
	}
	if last.IsZero() {
		last = begun
	}
	return now.Sub(last) > unprotectedAfter
}

// readHistory asks the database, once an hour, when it listed the last archive,
// whether the audit log matched its seals when it was last checked, and whether a
// difference keeps the books read-only.
func (b *backupWorker) readHistory(now time.Time) {
	if !b.ready.Load() || now.Sub(b.historyAsked) < time.Hour {
		return
	}
	b.historyAsked = now
	ctx, cancel := context.WithTimeout(b.service, 10*time.Second)
	defer cancel()
	c, err := b.connect(ctx, b.db.Database)
	if err != nil {
		return
	}
	defer c.Close(ctx)
	var last *time.Time
	var broken, held bool
	if err = c.QueryRow(ctx, `SELECT (SELECT max(completed_at) FROM backup_history),
		coalesce((SELECT outcome='broken' FROM audit_checks WHERE outcome<>'unfinished' ORDER BY id DESC LIMIT 1),false),
		books_held() IS NOT NULL`).Scan(&last, &broken, &held); err != nil {
		log.Print("The list of backups could not be read from the database")
		return
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	b.historyRead, b.logBroken, b.booksHeld = true, broken, held
	if last != nil {
		b.lastListed = *last
	}
}

// lateAfter is how long a scheduled job may be overdue before the alert address
// hears that it did not even start; one that failed told so itself.
const lateAfter = 6 * time.Hour

// remindEvery repeats a message while its cause lasts, remindAgain one the
// alert address did not take.
const (
	remindEvery = 7 * 24 * time.Hour
	remindAgain = time.Hour
)

// didNotStart says whether a schedule is late without an attempt since. Call under mu.
func (b *backupWorker) didNotStart(target string, now time.Time) bool {
	s := b.state.Schedules[target]
	if s.Cron == "" || target == "probe" && operatorBackupsOnly() {
		return false
	}
	h := b.last(target)
	next := regularRun(s, h)
	// While a repeat waits, the run after new bookings did start.
	if run := bookingRun(s, h); h.RetryAt == nil && !run.IsZero() && (next.IsZero() || run.Before(next)) {
		next = run
	}
	return !next.IsZero() && now.Sub(next) > lateAfter
}

// remind tells the alert address of what no job reports. Told says when it took
// the message, so that a restart does not repeat it; what is not known at the
// moment changes nothing. Call under mu.
func (b *backupWorker) remind(now time.Time) {
	// Whoever waits for the key was told so (tellKey).
	if b.keyMissing {
		b.heldUntil = now
	}
	if b.alert == nil || b.reminding || now.Before(b.remindAfter) {
		return
	}
	// Jobs run one after the other: what was due while none could start may still
	// be waiting for its turn.
	free := now.Sub(b.heldUntil) > lateAfter
	type reminder struct{ name, title, message string }
	var due []reminder
	cleared := false
	for _, about := range []struct {
		name         string
		known, holds bool
		text         func() (string, string)
	}{
		{"late local", free, b.didNotStart("local", now), func() (string, string) { return backupLateAlert("local") }},
		{"late s3", free, b.didNotStart("s3", now), func() (string, string) { return backupLateAlert("s3") }},
		{"late probe", free, b.didNotStart("probe", now), func() (string, string) { return backupLateAlert("probe") }},
		// A running job may be the backup that was missing.
		{"unprotected", b.historyRead && !b.active, b.unprotected(now), backupUnprotectedAlert},
		{"untested s3", !b.active, b.offsiteUntested(now), backupUntestedAlert},
		// What does not match a seal is known without the history of the checks.
		{"altered log", b.historyRead || b.sealBroken(), b.logBroken || b.sealBroken(), alteredLogAlert},
		{"unsealed log", b.sealTried, b.unsealed(now), unsealedLogAlert},
		{"held books", b.historyRead, b.booksHeld, heldBooksAlert},
		{"space", b.space != nil, b.space != nil && b.space.Low, func() (string, string) { return backupSpaceAlert(*b.space, now) }},
	} {
		told, before := b.state.Told[about.name]
		switch {
		case !about.known:
		case !about.holds && before:
			delete(b.state.Told, about.name)
			cleared = true
		case about.holds && now.Sub(told) >= remindEvery:
			title, message := about.text()
			due = append(due, reminder{about.name, title, message})
		}
	}
	if cleared {
		b.saveReminders()
	}
	if len(due) == 0 {
		return
	}
	b.reminding = true
	alert := b.alert
	b.jobs.Go(func() {
		var took []string
		for _, r := range due {
			if err := alert.send(r.title, r.message); err != nil {
				log.Printf("Backup alert not delivered: %v", err)
				continue
			}
			took = append(took, r.name)
		}
		b.mu.Lock()
		defer b.mu.Unlock()
		b.reminding = false
		if len(took) < len(due) {
			b.remindAfter = now.Add(remindAgain)
		}
		if len(took) == 0 {
			return
		}
		if b.state.Told == nil {
			b.state.Told = map[string]time.Time{}
		}
		for _, name := range took {
			b.state.Told[name] = now
		}
		b.saveReminders()
	})
}

func (b *backupWorker) saveReminders() {
	if err := b.persist(); err != nil {
		log.Print("Could not save which backup reminders were sent")
	}
}

func backupLateAlert(target string) (string, string) {
	what := map[string]string{
		"local": "Die geplante Sicherung auf den lokalen Speicher",
		"s3":    "Die geplante Kopie in den S3-Speicher",
		"probe": "Der geplante Wiederherstellungstest",
	}[target]
	return "BONFIRE: Sicherung nicht gestartet", what + " ist seit mehr als sechs Stunden fällig und wurde nicht gestartet. Details unter Verwaltung › Backup."
}

func backupUnprotectedAlert() (string, string) {
	return "BONFIRE: Keine Sicherung", "Seit mehr als einer Woche wurde keine Sicherung erstellt, und es ist kein Zeitplan eingerichtet. Einen Zeitplan unter Verwaltung › Backup einrichten."
}

func backupUntestedAlert() (string, string) {
	return "BONFIRE: Sicherung in S3 nicht getestet", "Seit mehr als 35 Tagen ist kein Wiederherstellungstest mit der Kopie im S3-Speicher gelungen. Einen Test unter Verwaltung › Backup starten."
}

func heldBooksAlert() (string, string) {
	return "BONFIRE: Eine Zahl weicht ab", "Eine Prüfung der Bücher hat eine Zahl gefunden, die nicht mehr stimmt. Bis das geklärt ist, lässt sich nur lesen. Details auf der Übersicht."
}

func alteredLogAlert() (string, string) {
	return "BONFIRE: Audit-Log stimmt nicht", "Die Prüfung des Audit-Logs hat veränderte oder fehlende Zeilen gefunden. Details unter Verwaltung › Systemstatus."
}

func backupSpaceAlert(space backupSpace, now time.Time) (string, string) {
	text := "Der Speicher für Sicherungen reicht nicht mehr für drei weitere Sicherungen."
	if space.Full != nil {
		text = "Der Speicher für Sicherungen reicht keinen ganzen Tag mehr."
		if days := int(space.Full.Sub(now) / (24 * time.Hour)); days == 1 {
			text = "Der Speicher für Sicherungen reicht noch etwa einen Tag."
		} else if days > 1 {
			text = fmt.Sprintf("Der Speicher für Sicherungen reicht noch etwa %d Tage.", days)
		}
	}
	return "BONFIRE: Speicher wird knapp", text + fmt.Sprintf(" Frei sind %d MB. Platz schaffen oder die Aufbewahrung unter Verwaltung › Backup verkürzen.", space.Free>>20)
}
