package main

import (
	"bytes"
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"log"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/minio/minio-go/v7"
)

// Each line of the audit log is sealed in the database it stands in, and so is the
// end the last check found (audit_checks.go). Whoever owns the database could write
// all of it anew. So the worker puts the ends of both chains into the S3 storage
// once a day, where one is set up, and compares the log with every seal it put there
// before. What it finds is told like a finding of the weekly check.
//
// A seal is an object of its own whose name says it all, so that one list compares
// them all. It holds no text of the log. When it came there the storage says, not
// BONFIRE: whoever replaces the seals as well leaves the day of that behind.

const (
	// sealFolder stands beside the archives, whose list leaves it out.
	sealFolder = "bonfire-log-seals/"
	sealLimit  = 2 * time.Minute
	// sealRetry is how long a seal waits that did not get there.
	sealRetry = time.Hour
	// unsealedAfter is how long the log may go without a seal until that is told.
	unsealedAfter = 3 * 24 * time.Hour
)

// logSeals is what the worker knows of its seals. ID names their folder: a second
// worker with the same storage, such as one that tries a restore on another host,
// seals a log that goes on differently and has a folder of its own.
type logSeals struct {
	ID    string    `json:"id"`
	Begun time.Time `json:"begun"`
	// Installation is the one whose log they are about, as the first of them found it.
	Installation string `json:"installation,omitempty"`
	// At is when the last seal got there, and Since how far back they prove the log.
	At    *time.Time `json:"at,omitempty"`
	Since *time.Time `json:"since,omitempty"`
	// Altered is the time of the first seal the log does not match.
	Altered *time.Time `json:"altered,omitempty"`
	// Restored are the times whose lines a restore took out of the log.
	Restored []logGap `json:"restored,omitempty"`
}

// logGap is the time between the last line that an archive's log had and its restore, on the database's clock as the seals.
type logGap struct {
	From  time.Time `json:"from"`
	Until time.Time `json:"until"`
}

// last is when the last seal got there; before the first, when one was first tried.
func (s *logSeals) last() time.Time {
	if s.At != nil {
		return *s.At
	}
	return s.Begun
}

// restored gives the seals of a log that goes on from where an archive's log ended, by a time. They take the place of s,
// which stays as it was: a round under way still compares the log before. Call under mu.
func (s *logSeals) restored(end, by time.Time) *logSeals {
	next := *s
	// Restored once more, the same archive covers the time before. The time of a seal is rounded up to a whole second.
	next.Restored = append(slices.DeleteFunc(slices.Clone(s.Restored), func(g logGap) bool { return g.From.Equal(end) }), logGap{end, by.Add(time.Second)})
	return &next
}

// judge says by what was compared at a time how far back the storage proves the log, and where it was altered. A seal from
// a time that a restore took out tells nothing of the log that is there now. Call under mu.
func (s *logSeals) judge(compared []comparedSeal, now time.Time) {
	// None excuses a seal that is still to come, also not once it is there: one that reaches so far is from a clock that was ahead.
	for i := range s.Restored {
		if latest := now.Add(time.Second); s.Restored[i].Until.After(latest) {
			s.Restored[i].Until = latest
		}
	}
	s.Since, s.Altered = nil, nil
	for _, seal := range compared {
		first, at := &s.Since, seal.Kept
		if !seal.Same {
			first, at = &s.Altered, seal.At
			if slices.ContainsFunc(s.Restored, func(g logGap) bool { return !at.Before(g.From) && at.Before(g.Until) }) {
				continue
			}
		}
		if *first == nil || at.Before(**first) {
			*first = &at
		}
	}
}

// logSeal is how far the log of an installation reached at a time, and when the storage got to know it.
type logSeal struct {
	savedBooks
	Kept         time.Time `json:"kept"`
	Installation string    `json:"-"`
}

// comparedSeal is a seal that is in the storage since Kept, and whether the log is the same as at its time.
type comparedSeal struct {
	At, Kept time.Time
	Same     bool
}

// sealName is the time, then for either chain how many lines it had and the digest
// of the last one.
var sealName = regexp.MustCompile(`^([0-9]{8}T[0-9]{6}Z)-operations-([0-9]{1,18})-([0-9a-f]{64}|)-finance-([0-9]{1,18})-([0-9a-f]{64}|)\.json$`)

func (s logSeal) name() string {
	ends := map[string]string{}
	for _, c := range s.Chains {
		ends[c.Lane] = strconv.FormatInt(c.Position, 10) + "-" + c.Digest
	}
	return s.At.UTC().Format(archiveTime) + "-operations-" + ends["Betrieb"] + "-finance-" + ends["Finanzen"] + ".json"
}

func readSeal(name string) (seal logSeal, ok bool) {
	part := sealName.FindStringSubmatch(name)
	if part == nil {
		return seal, false
	}
	at, err := time.Parse(archiveTime, part[1])
	seal.At = at
	for i, lane := range []string{"Betrieb", "Finanzen"} {
		// Eighteen digits always fit.
		position, _ := strconv.ParseInt(part[2+2*i], 10, 64)
		digest := part[3+2*i]
		if (position == 0) != (digest == "") {
			return seal, false
		}
		seal.Chains = append(seal.Chains, chainEnd{lane, position, digest})
	}
	return seal, err == nil
}

// sealTurn is when the log was last to be sealed, each day at 04:20 in Vienna:
// after the checks of the night.
func sealTurn(now time.Time) time.Time {
	return viennaTurn(now, 4, 20)
}

// sealDue starts the round of the day, which a job that runs holds back. Call under mu.
func (b *backupWorker) sealDue(now time.Time) {
	if b.s3 == nil || b.sealing || b.active || !b.ready.Load() {
		return
	}
	// It waits for an hour at most: a longer wait, like a last seal still to come, is from a clock that was wrong.
	if wait := b.sealAfter.Sub(now); wait > 0 && wait <= sealRetry {
		return
	}
	s := b.state.Seals
	if s == nil {
		s = &logSeals{ID: strings.ReplaceAll(uuid(), "-", ""), Begun: now}
		b.state.Seals = s
	}
	// Then the time without a seal runs from now on.
	if s.last().After(now) {
		s.At, s.Begun = nil, now
	}
	// The folder is saved before the first seal goes there. Where that fails for days, it is told like a storage that refuses.
	if s.At == nil {
		if err := b.persist(); err != nil && !errors.Is(err, errBackupStatePublished) {
			b.sealTried, b.sealAfter = true, now.Add(sealRetry)
			log.Print("Could not save where the audit log is sealed")
			return
		}
	}
	if s.At != nil && !s.At.Before(sealTurn(now)) || b.swapPending() {
		return
	}
	b.sealing = true
	folder := b.prefix + sealFolder + s.ID + "/"
	b.jobs.Go(func() {
		ctx, cancel := context.WithTimeout(b.service, sealLimit)
		defer cancel()
		compared, next, err := b.sealLog(ctx, folder)
		b.mu.Lock()
		defer b.mu.Unlock()
		b.sealing, b.sealTried = false, true
		if err != nil {
			b.sealAfter = now.Add(sealRetry)
			log.Printf("The audit log was not sealed in the S3 storage (%T)", err)
		}
		// What the earlier seals say holds also where the new one did not get there. While a restore is under way nobody knows
		// yet which log it was, and one that came in between took s from its place: the next round compares again.
		if compared == nil || b.promoting || b.swapPending() || b.state.Seals != s {
			return
		}
		if s.judge(compared, next.At); s.Altered != nil {
			log.Print("The audit log does not match its seal in the S3 storage: lines were altered or are missing")
		}
		if err == nil {
			s.At, s.Installation = &now, cmp.Or(s.Installation, next.Installation)
		}
		if err := b.persist(); err != nil {
			log.Print("Could not save when the audit log was sealed")
		}
	})
}

// sealLog compares the log with the seals in a folder and puts the next one there, which is first compared the next time:
// only then the storage says when it came. It gives what it compared, also where the next one did not get there.
func (b *backupWorker) sealLog(ctx context.Context, folder string) (compared []comparedSeal, next logSeal, err error) {
	held, err := b.heldSeals(ctx, folder)
	if err != nil {
		return nil, next, err
	}
	c, err := b.connect(ctx, b.db.Database)
	if err != nil {
		return nil, next, err
	}
	defer c.Close(ctx)
	err = pgx.BeginTxFunc(ctx, c, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly}, func(tx pgx.Tx) error {
		if err := tx.QueryRow(ctx, "SELECT installation::text FROM backup_installation").Scan(&next.Installation); err != nil {
			return err
		}
		ends, err := booksOf(ctx, tx)
		if err != nil {
			return err
		}
		// A whole second, by which every line in it was there.
		next.Chains, next.At = ends.Chains, ends.At.UTC().Add(time.Second-1).Truncate(time.Second)
		compared, err = compareSeals(ctx, tx, held)
		return err
	})
	if err != nil {
		return nil, next, err
	}
	name := next.name()
	if _, ok := readSeal(name); !ok {
		return compared, next, errors.New("The audit log does not say where it ends.")
	}
	text, err := json.MarshalIndent(map[string]any{
		"about":        "Siegel des Audit-Logs von BONFIRE: Länge und letzter Prüfwert jeder Kette zu diesem Zeitpunkt",
		"installation": next.Installation, "at": next.At, "chains": next.Chains}, "", "  ")
	if err != nil {
		return compared, next, err
	}
	_, err = b.s3.PutObject(ctx, b.bucket, folder+name, bytes.NewReader(text), int64(len(text)),
		minio.PutObjectOptions{ContentType: "application/json", SendContentMd5: true})
	return compared, next, err
}

// heldSeals lists the seals in a folder.
func (b *backupWorker) heldSeals(ctx context.Context, folder string) ([]logSeal, error) {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	held := []logSeal{}
	for obj := range b.s3.ListObjects(ctx, b.bucket, minio.ListObjectsOptions{Prefix: folder, Recursive: true}) {
		if obj.Err != nil {
			return nil, obj.Err
		}
		if seal, ok := readSeal(strings.TrimPrefix(obj.Key, folder)); ok {
			seal.Kept = obj.LastModified
			held = append(held, seal)
		}
	}
	return held, ctx.Err()
}

// compareSeals looks each seal's ends up in the log. An upgrade that ever seals the
// lines anew has to give the worker a new folder.
func compareSeals(ctx context.Context, tx pgx.Tx, seals []logSeal) ([]comparedSeal, error) {
	rows, err := tx.Query(ctx, `SELECT m.at,greatest(m.kept,m.at),bool_and(coalesce(encode(s.digest,'hex'),'')=e.digest)
		FROM jsonb_to_recordset($1::jsonb) m(at timestamptz,kept timestamptz,chains jsonb)
			CROSS JOIN LATERAL jsonb_to_recordset(m.chains) e(lane text,position bigint,digest text)
			LEFT JOIN audit_seals s ON s.lane=e.lane AND s.position=e.position
		GROUP BY m.at,m.kept,m.chains`, seals)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[comparedSeal])
}

// sealBroken says that the log does not match a seal. Call under mu.
func (b *backupWorker) sealBroken() bool {
	return b.s3 != nil && b.state.Seals != nil && b.state.Seals.Altered != nil
}

// unsealed says that no seal got into the storage for days, until one does. A worker
// that was off for so long tries first. Call under mu.
func (b *backupWorker) unsealed(now time.Time) bool {
	s := b.state.Seals
	if b.s3 == nil || s == nil || !b.sealTried {
		return false
	}
	return now.Sub(s.last()) > unsealedAfter
}

// sealStatus is what the pages learn of the seals; nothing without an S3 storage.
// Call under mu.
func (b *backupWorker) sealStatus(now time.Time) map[string]any {
	if b.s3 == nil {
		return nil
	}
	status := map[string]any{"late": b.unsealed(now)}
	if s := b.state.Seals; s != nil {
		status["at"], status["since"], status["altered"] = s.At, s.Since, s.Altered
	}
	return status
}

func unsealedLogAlert() (string, string) {
	return "BONFIRE: Audit-Log nicht versiegelt", "Seit mehr als drei Tagen ist kein Siegel des Audit-Logs in den S3-Speicher gekommen. Details unter Verwaltung › Systemstatus."
}
