package main

import (
	"cmp"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

const backupHome = "/var/lib/bonfire-backup"

func (b *backupWorker) connect(ctx context.Context, name string) (*pgx.Conn, error) {
	cfg := b.db.Copy()
	cfg.Database = name
	cfg.RuntimeParams["timezone"] = "UTC"
	return pgx.ConnectConfig(ctx, cfg)
}

func stateManifest(ctx context.Context, tx pgx.Tx, schema int) (backupManifest, error) {
	var m backupManifest
	err := tx.QueryRow(ctx, `SELECT (SELECT installation::text FROM backup_installation),(SELECT count(*) FROM fiscal_years),(SELECT count(*) FROM events),(SELECT count(*) FROM entries),(SELECT count(*) FROM originals)`).Scan(&m.Installation, &m.Years, &m.Workspaces, &m.Entries, &m.Originals)
	if err != nil {
		return m, err
	}
	// Stable ordering preserves associations, individual cent amounts and both original files.
	eventTable := "events"
	if schema >= 22 {
		eventTable = "event_records"
	}
	tables := []string{"fiscal_years", eventTable, "entries"}
	if schema >= 23 {
		tables = append(tables, "entry_removals")
	}
	if schema >= 34 {
		tables = append(tables, "wallet_catalog", "event_catalog_wallets")
	}
	if schema >= 35 {
		tables = append(tables, "wallet_batch_receipts")
	}
	if schema >= 38 {
		tables = append(tables, "audit", "audit_seals")
	}
	if schema >= 39 {
		tables = append(tables, "decision_evidence")
	}
	if schema >= 37 {
		tables = append(tables, "wallet_receipt_revisions")
	}
	if schema >= 36 {
		tables = append(tables, "fire_accounts", "fire_account_links", "fire_year_counts", "event_closures", "period_closures", "audit_chain_heads")
	}
	// Cashbook bookings assigned to events, and results of settlement sheets.
	if schema >= 53 {
		tables = append(tables, "event_booking_revisions")
	}
	if schema >= 54 {
		tables = append(tables, "event_result_revisions")
	}
	// The pictures behind the sign-in card.
	if schema >= 57 {
		tables = append(tables, "sign_in_pictures", "sign_in_picture_files")
	}
	if schema >= 58 {
		tables = append(tables, "session_policy")
	}
	if schema >= 62 {
		// The contacts carry the identifiers a file is checked against.
		tables = append(tables, "directory", "donation_reports", "donation_report_steps", "donation_refs", "donation_transmissions")
	}
	// Each table is read once; its rows go into its own checksum and, for the
	// tables named above, into the one of earlier releases.
	named, all, own := sha256.New(), sha256.New(), map[string][]byte{}
	read := func(table string, into io.Writer) error {
		rows, err := tx.Query(ctx, "SELECT sha256(convert_to(to_jsonb(r)::text,'UTF8')) FROM "+pgx.Identifier{table}.Sanitize()+" r ORDER BY 1")
		if err != nil {
			return err
		}
		var sum []byte
		h := sha256.New()
		_, err = pgx.ForEachRow(rows, []any{&sum}, func() error {
			_, err := io.MultiWriter(h, into).Write(sum)
			return err
		})
		own[table] = h.Sum(nil)
		return err
	}
	for _, table := range append(tables, "originals") {
		named.Write([]byte(table))
		if err = read(table, named); err != nil {
			return m, err
		}
	}
	// Every table counts here, so that a new one cannot be left out.
	rows, err := tx.Query(ctx, "SELECT relname::text FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind='r' ORDER BY relname")
	if err != nil {
		return m, err
	}
	every, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return m, err
	}
	for _, table := range every {
		if own[table] == nil {
			if err = read(table, io.Discard); err != nil {
				return m, err
			}
		}
		all.Write([]byte(table))
		all.Write(own[table])
	}
	m.DataHash, m.AllHash = hex.EncodeToString(named.Sum(nil)), hex.EncodeToString(all.Sum(nil))
	return m, nil
}

// pgTool prepares pg_dump or pg_restore for a database of this worker's server.
func (b *backupWorker) pgTool(ctx context.Context, name, dbname string, args ...string) (*exec.Cmd, error) {
	var cmd *exec.Cmd
	switch name {
	case "pg_dump":
		cmd = exec.CommandContext(ctx, "pg_dump", args...) // #nosec G204 -- internal pg_dump options only, credentials are supplied via the environment.
	case "pg_restore":
		cmd = exec.CommandContext(ctx, "pg_restore", args...) // #nosec G204 -- internal options only, the dump comes on its input, no shell.
	default:
		return nil, errors.New("unsupported PostgreSQL client")
	}
	cmd.Env = []string{"PATH=" + os.Getenv("PATH"), "PGHOST=" + b.db.Host, "PGPORT=" + fmt.Sprint(b.db.Port), "PGUSER=" + b.db.User, "PGPASSWORD=" + b.db.Password, "PGDATABASE=" + dbname, "PGCLIENTENCODING=UTF8"}
	// Decided once at worker start (runBackupWorker); computed here only
	// for workers built without that step.
	tlsEnv := b.toolTLS
	if tlsEnv == nil {
		var err error
		if tlsEnv, err = backupToolEnv(b.db, os.Getenv("DATABASE_URL"), clientCertDir(), os.Getenv, environmentNames()); err != nil {
			return nil, err
		}
	}
	cmd.Env = append(cmd.Env, tlsEnv...)
	return cmd, nil
}

// sealDump lets pg_dump write straight into a new archive, so the dump lies
// nowhere unencrypted and only the disk bounds its size. The archive gets its
// end once pg_dump has succeeded; without it, it opens for no restore.
func (b *backupWorker) sealDump(ctx context.Context, db, snapshot, path string, m backupManifest) (string, error) {
	tool, err := b.pgTool(ctx, "pg_dump", db, "--format=custom", "--snapshot="+snapshot)
	if err != nil {
		return "", err
	}
	out, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600) // #nosec G304 -- server-generated UUID filename inside MkdirTemp.
	if err != nil {
		return "", err
	}
	fingerprint := sha256.New()
	file := &spaceWriter{dst: out, capacity: func() map[string]uint64 { return diskCapacity(filepath.Dir(path)) }}
	archive, err := sealBackup(io.MultiWriter(file, fingerprint), b.archiveKey(), m)
	if err == nil {
		tool.Stdout = archive
		if err = tool.Run(); err == nil {
			err = archive.Close()
		} else {
			// An archive that takes nothing more ends pg_dump as well.
			err = cmp.Or(archive.err, errors.New("pg_dump failed"))
		}
	}
	if err == nil {
		err = out.Sync()
	}
	return hex.EncodeToString(fingerprint.Sum(nil)), cmp.Or(err, out.Close())
}

// loadDump gives an archive's dump to pg_restore while it is unsealed. The
// database counts only if pg_restore succeeded and the archive was complete.
func (b *backupWorker) loadDump(ctx context.Context, db string, dump *archiveReader, args ...string) error {
	tool, err := b.pgTool(ctx, "pg_restore", db, append(args, "--dbname="+db)...)
	if err != nil {
		return err
	}
	tool.Stdin = dump
	err = tool.Run()
	// A dump that breaks off ends pg_restore as well.
	if broken := dump.failure(); broken != nil {
		return broken
	}
	if err != nil {
		return errors.New("pg_restore failed")
	}
	// pg_restore may end before the archive does, whose end is checked too.
	_, err = io.Copy(io.Discard, dump)
	return err
}

// writtenArchive is what a backup wrote: its name, its digest, how far it reaches
// and, in S3, what reading it back came to (checkUpload).
type writtenArchive struct {
	name, digest, upload string
	saved                *savedBooks
}

// makeArchive writes an archive. Its name is known also where it could not be
// brought to its place.
func (b *backupWorker) makeArchive(ctx context.Context, db, target string) (made writtenArchive, err error) {
	c, err := b.connect(ctx, db)
	if err != nil {
		return made, err
	}
	defer c.Close(ctx)
	tx, err := c.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return made, err
	}
	defer tx.Rollback(ctx)
	var schema int
	if err = tx.QueryRow(ctx, "SELECT max(version) FROM migrations").Scan(&schema); err != nil {
		return made, err
	}
	// The backup before a migration may read a schema without the chains.
	if schema >= 20 {
		if made.saved, err = booksOf(ctx, tx); err != nil {
			return made, err
		}
	}
	m, err := stateManifest(ctx, tx, schema)
	if err != nil {
		return made, err
	}
	m.Created = time.Now().UTC().Format(time.RFC3339Nano)
	var snap string
	if err = tx.QueryRow(ctx, "SELECT pg_export_snapshot()").Scan(&snap); err != nil {
		return made, err
	}
	made.name = "bonfire-" + time.Now().UTC().Format(archiveTime) + "-" + uuid() + ".dump.enc"
	// The archive grows on the backup volume, so publication uses an atomic rename.
	dir, err := os.MkdirTemp(b.storageRoot(), ".job-")
	if err != nil {
		return made, err
	}
	defer os.RemoveAll(dir)
	tmp := filepath.Join(dir, made.name)
	if made.digest, err = b.sealDump(ctx, db, snap, tmp, m); err != nil {
		return made, err
	}
	if err = tx.Commit(ctx); err != nil {
		return made, err
	}
	if target == "s3" {
		made.upload, err = b.putS3(ctx, made.name, tmp)
	} else {
		err = os.Rename(tmp, filepath.Join(b.storageRoot(), made.name))
		if err == nil {
			var dir *os.File
			dir, err = os.Open(b.storageRoot())
			if err == nil {
				err = errors.Join(dir.Sync(), dir.Close())
			}
		}
	}
	return made, err
}

// removeUnfinished removes what jobs of a killed worker left behind: archives
// broken off, and from earlier releases dumps in the clear. No job may run.
func (b *backupWorker) removeUnfinished() {
	left, err := filepath.Glob(filepath.Join(b.storageRoot(), ".job-*"))
	for _, dir := range left {
		err = errors.Join(err, os.RemoveAll(dir))
	}
	if err != nil {
		log.Print("Failed to remove what an interrupted backup job left behind")
	}
}

func dbIdent(name string) string { return pgx.Identifier{name}.Sanitize() }

// stagedArchive is an archive loaded into a database of its own: that database,
// the manifest, the SHA-256 of the file, and where and when the audit log ended
// in it.
type stagedArchive struct {
	db, hash string
	manifest backupManifest
	chains   []chainEnd
	logEnd   time.Time
}

func (b *backupWorker) stage(ctx context.Context, target, name string) (*stagedArchive, error) {
	src, err := b.openArchive(ctx, target, name)
	if err != nil {
		return nil, err
	}
	defer src.Close()
	return b.stageArchive(ctx, src, nil)
}

func (b *backupWorker) stageArchive(ctx context.Context, src io.Reader, authorization *restoreAuthorization) (*stagedArchive, error) {
	fingerprint := sha256.New()
	m, dump, err := unsealBackup(io.TeeReader(src, fingerprint), b.archiveKey())
	if err != nil {
		return nil, err
	}
	if authorization != nil && authorization.Installation != m.Installation {
		return nil, errRestoreNotAuthorized
	}
	admin, err := b.connect(ctx, "postgres")
	if err != nil {
		return nil, err
	}
	defer admin.Close(ctx)
	// The archive's grants and runtimeGrants name both application roles; a
	// fresh cluster gets them without login, which configureRuntime adds.
	for _, role := range backupAppRoles {
		if _, err = admin.Exec(ctx, "DO $$ BEGIN IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='"+role+"') THEN CREATE ROLE "+pgx.Identifier{role}.Sanitize()+" NOLOGIN; END IF; END $$"); err != nil {
			return nil, err
		}
	}
	db := "bf_probe_" + strings.ReplaceAll(uuid(), "-", "")
	// Exclude normal clients from temporary databases before loading private backup data.
	if _, err = admin.Exec(ctx, "CREATE DATABASE "+dbIdent(db)+" TEMPLATE template0 CONNECTION LIMIT 0"); err != nil {
		return nil, err
	}
	keep := false
	defer func() {
		if !keep {
			clean, cancel := context.WithTimeout(context.Background(), 30*time.Second)
			defer cancel()
			if _, err := admin.Exec(clean, "DROP DATABASE IF EXISTS "+dbIdent(db)+" WITH (FORCE)"); err != nil {
				log.Print("Failed to remove temporary restore database")
			}
		}
	}()
	// Start closed, then enable the owner after revoking public access.
	if _, err = admin.Exec(ctx, "REVOKE CONNECT ON DATABASE "+dbIdent(db)+" FROM PUBLIC"); err != nil {
		return nil, err
	}
	if _, err = admin.Exec(ctx, "ALTER DATABASE "+dbIdent(db)+" CONNECTION LIMIT -1"); err != nil {
		return nil, err
	}
	restoreArgs := []string{"--exit-on-error", "--single-transaction", "--no-owner"}
	if authorization != nil {
		// Roles and grants are installation policy, not part of an isolated data verification.
		restoreArgs = append(restoreArgs, "--no-acl")
	}
	if err = b.loadDump(ctx, db, dump, restoreArgs...); err != nil {
		return nil, err
	}
	digest := hex.EncodeToString(fingerprint.Sum(nil))
	if authorization != nil && authorization.SHA256 != digest {
		return nil, errRestoreNotAuthorized
	}
	restored, err := b.connect(ctx, db)
	if err != nil {
		return nil, err
	}
	defer restored.Close(ctx)
	var v int
	if err = restored.QueryRow(ctx, "SELECT max(version) FROM migrations").Scan(&v); err != nil {
		return nil, err
	}
	files, err := migrations.ReadDir(".")
	if err != nil || v < 21 || v > len(files) {
		return nil, errors.New("Schema version mismatch. Test the restore with a matching BONFIRE version.")
	}
	for i := 1; i <= v; i++ {
		raw, err := migrations.ReadFile(fmt.Sprintf("%03d.sql", i))
		if err != nil {
			return nil, err
		}
		var digest string
		if err = restored.QueryRow(ctx, "SELECT digest FROM migrations WHERE version=$1", i).Scan(&digest); err != nil {
			return nil, err
		}
		if digest != migrationHash(raw, false) && digest != migrationHash(raw, true) {
			return nil, errors.New("Migration verification mismatch.")
		}
	}
	tx, err := restored.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead})
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	// Verify the sealed manifest against the original schema before upgrading
	// the isolated candidate. Its fingerprint stays bound to the uploaded bytes.
	check, err := stateManifest(ctx, tx, v)
	if err != nil {
		return nil, err
	}
	if m.Installation != "" && !m.describes(check) {
		return nil, errors.New("The checksums or financial records differ from the backup manifest.")
	}
	if m.Installation == "" {
		check.Installation = ""
		m = check
	}
	// Before the upgrade, which writes to the log. Until schema 38 it named no entries.
	var ends *savedBooks
	if v >= 38 {
		if ends, err = booksOf(ctx, tx); err != nil {
			return nil, err
		}
	}
	// A log without a line ended before any seal.
	var logEnd time.Time
	if err = tx.QueryRow(ctx, "SELECT coalesce((SELECT at FROM audit ORDER BY id DESC LIMIT 1),'epoch')").Scan(&logEnd); err != nil {
		return nil, err
	}
	if v < len(files) {
		for version := v + 1; version <= len(files); version++ {
			if err = applyUpgrade(ctx, tx, version, fmt.Sprintf("%03d.sql", version)); err != nil {
				return nil, err
			}
		}
		moveBookMark(ctx, tx)
	}
	if authorization != nil || v < len(files) {
		if _, err = tx.Exec(ctx, runtimeGrants); err != nil {
			return nil, err
		}
	}
	// A new database lets PUBLIC create temporary tables; a restored one is
	// limited as at startup before it can be promoted.
	if _, err = tx.Exec(ctx, appRoleLimits); err != nil {
		return nil, err
	}
	if err = tx.Commit(ctx); err != nil {
		return nil, err
	}
	keep = true
	staged := &stagedArchive{db: db, hash: digest, manifest: m, logEnd: logEnd}
	if ends != nil {
		staged.chains = ends.Chains
	}
	return staged, nil
}

type swapJournal struct {
	Original, Staged uint32
	FallbackDB, User string
	// Job is the restore this swap belongs to, whose line in the history says
	// how it ended (recordRestore). Journals of earlier releases have none.
	Job backupResult `json:"Job,omitzero"`
	// LogEnd is the time of the last line in the archive's audit log: seals from
	// then on tell nothing of the restored one (logSeals). Journals of earlier
	// releases do not say it.
	LogEnd time.Time `json:"LogEnd,omitzero"`
	// Moved is the installation the archive comes from, where that is not the one of the database it takes the place of.
	Moved string `json:"Moved,omitempty"`
	// ended is a time on the database's clock, as LogEnd is, by which the switch
	// was over. It is asked for anew each time the journal is read (finishSwap).
	ended time.Time
	// Effective are the schedule receipts that recovery journals once the
	// staged database is live (adoptEffectiveSchedules); an aborted swap
	// drops them.
	Effective []scheduleChange `json:"Effective,omitempty"`
}

func retainIssuedNumbers(ctx context.Context, frozen *pgx.Conn, staged factorExecutor) error {
	var block int64
	if err := frozen.QueryRow(ctx, "SELECT last_value FROM number_blocks").Scan(&block); err != nil {
		return err
	}
	if _, err := staged.Exec(ctx, "SELECT setval('number_blocks',greatest($1,(SELECT last_value FROM number_blocks)),true)", block); err != nil {
		return err
	}
	rows, err := frozen.Query(ctx, `SELECT d.id::text,greatest(d.online_number_floor,coalesce(max(o.number)+1,0)) FROM devices d LEFT JOIN originals o ON d.id=o.device WHERE d.online_actor GROUP BY d.id HAVING greatest(d.online_number_floor,coalesce(max(o.number)+1,0))>0`)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		var floor int64
		if err = rows.Scan(&id, &floor); err != nil {
			return err
		}
		if _, err = staged.Exec(ctx, "UPDATE devices SET online_number_floor=greatest(online_number_floor,$2) WHERE id=$1", id, floor); err != nil {
			return err
		}
	}
	return rows.Err()
}

var errRestoreUnconfirmed = errors.New("restored database connection unconfirmed")
var errRestoredPending = errors.New("restore committed with pending recovery bookkeeping")

// errNotSwitched marks what is left to do once the original database is known
// to be the live one: the restore failed, whatever became of its journal.
var errNotSwitched = errors.New("the original database is still the live one")

// errEarlierRestorePending refuses a promotion while an earlier one's journal
// cannot be finished. It is distinct from errRestoredPending, which reports
// that the requested restore itself is live.
var errEarlierRestorePending = errors.New("An earlier restore is still being completed. Try again shortly.")

// storedJournalActor maps the operational names that older workers wrote to
// swap journals and pending receipts to their legacy audit identities. It
// runs in Go because a restored database may predate migration 041.
func storedJournalActor(actor string) string {
	if actor == "System" || actor == "Operator" {
		return "legacy/" + actor
	}
	return actor
}

// receiptActor spells a journal actor the way the restored database's own
// audit schema stores it. From migration 041 on, operational identities are
// namespaced (storedJournalActor). Older schemas keep the plain names System
// and Operator, which their 038 trigger preserves and audit_stored_actor_id
// later reads as the legacy identities; a namespaced name would be hashed
// into a personal pseudonym there.
func receiptActor(ctx context.Context, dest *pgx.Conn, actor string) (string, error) {
	var namespaced bool
	if err := dest.QueryRow(ctx, "SELECT to_regprocedure('public.audit_stored_actor_id(text)') IS NOT NULL").Scan(&namespaced); err != nil {
		return "", err
	}
	if namespaced {
		return storedJournalActor(actor), nil
	}
	switch actor {
	case "service/system", "legacy/System":
		return "System", nil
	case "service/operator", "legacy/Operator":
		return "Operator", nil
	}
	return actor, nil
}

// recoverSwap settles what an earlier restore left open and tells how that
// restore ended. An alert its own job has sent is not repeated.
func (b *backupWorker) recoverSwap(ctx context.Context, c *pgx.Conn) error {
	b.mu.Lock()
	before := slices.Clone(b.state.Recent)
	b.mu.Unlock()
	ended, _, err := b.settleSwap(ctx, c)
	if err != nil || ended.Job == "" {
		return err
	}
	b.auditResult(ended)
	if !slices.ContainsFunc(before, func(r backupResult) bool { return r.Job == ended.Job && r.Outcome == ended.Outcome }) {
		b.alertResult(ended, false, nil)
	}
	return nil
}

// settleSwap finishes or drops the journaled switch. It says whether the
// restored database is the live one and returns the result of its restore.
func (b *backupWorker) settleSwap(ctx context.Context, c *pgx.Conn) (ended backupResult, live bool, err error) {
	var j swapJournal
	if j, live, err = b.finishSwap(ctx, c); err != nil || j.FallbackDB == "" {
		return j.Job, live, err
	}
	// The history names the result before the journal goes, so a stop between
	// the two loses neither.
	if ended, err = b.recordRestore(j, live); err == nil {
		err = os.Remove(filepath.Join(b.storageRoot(), ".swap.json"))
	}
	switch {
	case err != nil && live:
		err = errors.Join(errRestoredPending, err)
	case err != nil:
		err = errors.Join(errNotSwitched, err)
	}
	return ended, live, err
}

// finishSwap opens the database that is live after a journaled switch and,
// where that is the restored one, completes its records. Without a journal the
// one it returns is empty.
func (b *backupWorker) finishSwap(ctx context.Context, c *pgx.Conn) (j swapJournal, live bool, err error) {
	// Startup and replacement connections must serialize journal recovery with live jobs.
	var locked bool
	if err := c.QueryRow(ctx, "SELECT pg_try_advisory_lock(751036)").Scan(&locked); err != nil {
		return j, false, err
	}
	if !locked {
		return j, false, errors.New("another backup job holds the recovery lock")
	}
	data, err := os.ReadFile(filepath.Join(b.storageRoot(), ".swap.json")) // #nosec G304 -- fixed backupHome/.swap.json, never a request path.
	if os.IsNotExist(err) {
		return j, false, nil
	}
	if err != nil {
		return j, false, err
	}
	if err = json.Unmarshal(data, &j); err != nil {
		return j, false, err
	}
	var oid uint32
	if err = c.QueryRow(ctx, "SELECT oid,now() FROM pg_database WHERE datname=$1", b.db.Database).Scan(&oid, &j.ended); err != nil {
		return j, false, err
	}
	if oid != j.Original && oid != j.Staged {
		return j, false, errors.New("Could not verify the database identity after restore.")
	}
	if oid == j.Original {
		defer func() {
			if err != nil {
				err = errors.Join(errNotSwitched, err)
			}
		}()
	}
	if _, err = c.Exec(ctx, "ALTER DATABASE "+dbIdent(b.db.Database)+" ALLOW_CONNECTIONS true"); err != nil {
		return j, false, err
	}
	if oid == j.Staged {
		// The staged database is live: journal its effective schedules first,
		// so neither a failed receipt below nor a stop loses them.
		if err := b.adoptEffectiveSchedules(j.Effective); err != nil {
			return j, true, errors.Join(errRestoredPending, err)
		}
		dest, err := b.connect(ctx, b.db.Database)
		if err != nil {
			return j, true, errors.Join(errRestoreUnconfirmed, err)
		}
		defer dest.Close(ctx)
		// The restored database may predate migration 041 or 038.
		actor, err := receiptActor(ctx, dest, j.User)
		if err != nil {
			return j, true, errors.Join(errRestoredPending, err)
		}
		if _, err = dest.Exec(ctx, "INSERT INTO audit(username,action,subject) SELECT $1,'Wiederherstellung übernommen',$2 WHERE NOT EXISTS(SELECT FROM audit WHERE action='Wiederherstellung übernommen' AND subject=$2)", actor, j.FallbackDB); err != nil {
			return j, true, errors.Join(errRestoredPending, err)
		}
	}
	return j, oid == j.Staged, nil
}

// promote makes the staged database the live one. An archive of another
// installation is admitted only for an operator's restore from the host: the
// browser's job "promote" stays bound to this installation.
func (b *backupWorker) promote(ctx context.Context, c *pgx.Conn, archive *stagedArchive, job backupResult) (result error) {
	stage, m := archive.db, archive.manifest
	// An earlier promotion's journal may hold the only copy of its receipts:
	// finish it first, and refuse this promotion while that fails. Only an
	// existing journal is reported as an earlier restore; any other failure
	// keeps its cause.
	_, journalErr := os.Stat(filepath.Join(b.storageRoot(), ".swap.json"))
	if err := b.recoverSwap(ctx, c); err != nil {
		if journalErr == nil {
			log.Print("A new restore waits for an earlier restore's journal")
			return errEarlierRestorePending
		}
		return err
	}
	live := b.db.Database
	before, err := b.connect(ctx, live)
	if err != nil {
		return err
	}
	var lineage string
	err = before.QueryRow(ctx, "SELECT installation::text FROM backup_installation").Scan(&lineage)
	defer before.Close(ctx)
	if err != nil {
		return err
	}
	if m.Installation == "" || (job.Action != "restore" && m.Installation != lineage) {
		return errors.New("This backup belongs to another installation or uses a legacy format. Restore is blocked.")
	}
	dest, err := b.connect(ctx, stage)
	if err != nil {
		return err
	}
	err = pgx.BeginFunc(ctx, dest, func(tx pgx.Tx) error {
		if err := setAuditActor(ctx, tx, job.Actor); err != nil {
			return err
		}
		// What lets somebody in may have been revoked since the backup: a session, or the link to send a receipt.
		_, err := tx.Exec(ctx, "DELETE FROM receipt_requests; DELETE FROM sessions; DELETE FROM password_changes; DELETE FROM login_challenges; DELETE FROM mfa_enrollments; DELETE FROM passkey_challenges; UPDATE devices SET secret=sha256(uuid_send(gen_random_uuid())) WHERE NOT online_actor")
		return err
	})
	err = errors.Join(err, dest.Close(ctx))
	if err != nil {
		return err
	}
	prev := "bf_rollback_" + strings.ReplaceAll(uuid(), "-", "")
	j := swapJournal{User: job.Actor, FallbackDB: prev, Job: job, LogEnd: archive.logEnd}
	if m.Installation != lineage {
		j.Moved = m.Installation
	}
	// The command handler refuses schedule changes while promoting, so these
	// are the schedules in effect after the cutover.
	b.mu.Lock()
	j.Effective = b.effectiveReceipts(job.Actor)
	b.mu.Unlock()
	err = c.QueryRow(ctx, "SELECT a.oid,b.oid FROM pg_database a,pg_database b WHERE a.datname=$1 AND b.datname=$2", live, stage).Scan(&j.Original, &j.Staged)
	if err != nil {
		return err
	}
	if err = b.saveBackupJSON(".swap.json", j); err != nil {
		return err
	}
	committing := false
	// Crash recovery reopens the original or records the committed swap by OID.
	defer func() {
		clean, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		control := c
		if control.IsClosed() {
			fresh, err := b.connect(clean, "postgres")
			if err != nil {
				result = switchResult(result, false, committing, err)
				return
			}
			defer fresh.Close(clean)
			control = fresh
		}
		_, live, err := b.settleSwap(clean, control)
		result = switchResult(result, live, committing, err)
	}()
	if _, err = c.Exec(ctx, "ALTER DATABASE "+dbIdent(live)+" ALLOW_CONNECTIONS false"); err != nil {
		return err
	}
	if _, err = c.Exec(ctx, "SELECT pg_terminate_backend(pid,10000) FROM pg_stat_activity WHERE datname=$1 AND pid!=$2", live, before.PgConn().PID()); err != nil {
		return err
	}
	// The source is now write-frozen. Advance all allocation high-water marks
	// before cutting over, including actors and receipts absent from the snapshot.
	staged, err := b.connect(ctx, stage)
	if err != nil {
		return err
	}
	err = pgx.BeginFunc(ctx, staged, func(tx pgx.Tx) error {
		if err := setAuditActor(ctx, tx, job.Actor); err != nil {
			return err
		}
		return retainIssuedNumbers(ctx, before, tx)
	})
	if err != nil {
		return errors.Join(err, staged.Close(ctx))
	}
	if err = staged.Close(ctx); err != nil {
		return err
	}
	if err = before.Close(ctx); err != nil {
		return err
	}
	// Keep the complete, frozen pre-restore database as an independent rollback copy.
	tx, err := c.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if _, err = tx.Exec(ctx, "ALTER DATABASE "+dbIdent(live)+" RENAME TO "+dbIdent(prev)); err != nil {
		return err
	}
	if _, err = tx.Exec(ctx, "ALTER DATABASE "+dbIdent(stage)+" RENAME TO "+dbIdent(live)); err != nil {
		return err
	}
	for _, role := range backupAppRoles {
		if _, err = tx.Exec(ctx, "GRANT CONNECT ON DATABASE "+dbIdent(live)+" TO "+pgx.Identifier{role}.Sanitize()); err != nil {
			return err
		}
	}
	if _, err = tx.Exec(ctx, "ALTER DATABASE "+dbIdent(live)+" CONNECTION LIMIT -1"); err != nil {
		return err
	}
	committing = true
	return tx.Commit(ctx)
}

// switchResult is the outcome of a promotion once its journal was looked at.
// The commit's answer can be lost although the databases were switched, so the
// database that is live decides, and only without that knowledge the restore is
// unconfirmed rather than failed.
func switchResult(result error, live, committing bool, settled error) error {
	switch {
	case live:
		return settled
	case committing && settled != nil && !errors.Is(settled, errNotSwitched):
		return errors.Join(errRestoreUnconfirmed, result, settled)
	}
	return errors.Join(result, settled)
}

// backupAllowedKeys are the only DATABASE_URL settings the backup worker
// accepts. pgx itself enforces the list (ConnStringAllowedKeys), so the
// worker never parses the connection string on its own. Certificate files
// come from PGSSLROOTCERT, PGSSLCERT and PGSSLKEY, which pgx and libpq read
// the same way.
var backupAllowedKeys = []string{"host", "port", "user", "password", "dbname", "sslmode",
	"application_name", "connect_timeout", "statement_timeout", "lock_timeout"}

// backupClientTLS gives pg_dump and pg_restore the TLS policy that pgx
// resolved for the worker's own connection. The mode comes from the parsed
// pgx configuration itself (pgxTLSMode), and pgx confirms the root
// certificate input (samePgxRoots). Certificate paths come only from the
// environment and the default certificate directory, in pgx's order.
// Anything the tools could not apply in the same way stops the worker.
// BONFIRE_BACKUP_PGSSLMODE may only strengthen the mode.
func backupClientTLS(cfg *pgx.ConnConfig, databaseURL, certDir string, getenv func(string) string) ([]string, error) {
	allowed := pgx.ParseConfigOptions{ParseConfigOptions: pgconn.ParseConfigOptions{ConnStringAllowedKeys: backupAllowedKeys}}
	if _, err := pgx.ParseConfigWithOptions(databaseURL, allowed); err != nil {
		return nil, fmt.Errorf("DATABASE_URL may only set %s for the backup worker. Name certificate files with PGSSLROOTCERT, PGSSLCERT and PGSSLKEY.", strings.Join(backupAllowedKeys, ", "))
	}
	// pg_dump and pg_restore receive only the first host (PGHOST). Another
	// host in the list would be a server the tools never try, under a policy
	// pgx may have resolved differently.
	for _, f := range cfg.Fallbacks {
		if f.Host != cfg.Host || f.Port != cfg.Port {
			return nil, errors.New("DATABASE_URL lists several hosts, but the backup tools connect only to the first. Use a single host.")
		}
	}
	exists := func(path string) bool {
		_, err := os.Stat(path)
		return path != "" && err == nil
	}
	// pgconn's order: defaults from the client certificate directory (root.crt
	// alone, the client pair only when both exist), then the environment,
	// each key on its own. The connection string cannot name certificates.
	defaults := map[string]string{}
	if certDir != "" {
		if root := filepath.Join(certDir, "root.crt"); exists(root) {
			defaults["PGSSLROOTCERT"] = root
		}
		cert, key := filepath.Join(certDir, "postgresql.crt"), filepath.Join(certDir, "postgresql.key")
		if exists(cert) && exists(key) {
			defaults["PGSSLCERT"], defaults["PGSSLKEY"] = cert, key
		}
	}
	values := map[string]string{}
	for _, name := range []string{"PGSSLROOTCERT", "PGSSLCERT", "PGSSLKEY"} {
		values[name] = getenv(name)
		if values[name] == "" {
			values[name] = defaults[name]
		}
	}
	if err := samePgxRoots(cfg, values["PGSSLROOTCERT"]); err != nil {
		return nil, err
	}
	mode := pgxTLSMode(cfg)
	if override := getenv("BONFIRE_BACKUP_PGSSLMODE"); override != "" {
		strength, known := backupTLSStrength[override]
		if !known {
			return nil, fmt.Errorf("The sslmode %q is not supported for backups.", override)
		}
		// With a named root, require verifies the CA in pgx and libpq alike.
		if override == "require" && values["PGSSLROOTCERT"] != "" && values["PGSSLROOTCERT"] != "system" {
			override, strength = "verify-ca", backupTLSStrength["verify-ca"]
		}
		if strength < backupTLSStrength[mode] {
			return nil, fmt.Errorf("BONFIRE_BACKUP_PGSSLMODE=%s is weaker than the worker's %s.", override, mode)
		}
		mode = override
	}
	if mode == "disable" {
		return []string{"PGSSLMODE=disable"}, nil
	}
	// The worker (Go) and libpq (OpenSSL) each have their own system trust
	// store, and nothing shows that both hold the same CAs, so verify-ca and
	// verify-full need a named CA file, which both read.
	if (mode == "verify-ca" || mode == "verify-full") && (values["PGSSLROOTCERT"] == "" || values["PGSSLROOTCERT"] == "system") {
		return nil, fmt.Errorf("sslmode=%s needs PGSSLROOTCERT naming a CA certificate file for the backup tools.", mode)
	}
	// Every TLS file input reaches libpq explicitly, so it never falls back
	// to its own ~/.postgresql defaults where pgx used none. pgx does not
	// verify the server in allow or prefer, nor in require without a root;
	// libpq treats a root file that does not exist the same way. Without a
	// client pair, sslcertmode=disable sends no client certificate.
	if mode == "allow" || mode == "prefer" || values["PGSSLROOTCERT"] == "" {
		values["PGSSLROOTCERT"] = libpqNoFile
	}
	if values["PGSSLCERT"] == "" {
		delete(values, "PGSSLKEY")
		values["PGSSLCERTMODE"] = "disable"
	}
	env := []string{"PGSSLMODE=" + mode}
	for name, value := range values {
		if value != "" {
			env = append(env, name+"="+value)
		}
	}
	slices.Sort(env)
	return env, nil
}

// samePgxRoots lets pgx itself confirm the root certificate input the tools
// will use: parsed on its own, it must give exactly the trust pool pgx built
// for the worker's connection. Any difference in parsing stops the worker
// instead of letting the tools verify the server against something else.
func samePgxRoots(cfg *pgx.ConnConfig, root string) error {
	want := cfg.TLSConfig
	for _, f := range cfg.Fallbacks {
		if want == nil {
			want = f.TLSConfig
		}
	}
	if want == nil {
		return nil // no TLS at all, nothing to verify against
	}
	quote := func(v string) string {
		return "'" + strings.NewReplacer(`\`, `\\`, `'`, `\'`).Replace(v) + "'"
	}
	probe, err := pgx.ParseConfig("host=" + quote(cfg.Host) + " port=" + strconv.Itoa(int(cfg.Port)) + " sslmode=require sslcert='' sslkey='' sslrootcert=" + quote(root))
	if err != nil {
		return fmt.Errorf("The backup tools cannot load the root certificate %q: %w", root, err)
	}
	got := probe.TLSConfig.RootCAs
	if (got == nil) != (want.RootCAs == nil) || (got != nil && !got.Equal(want.RootCAs)) {
		return errors.New("The backup tools would verify the server against other root certificates than the worker. Set PGSSLROOTCERT instead of sslrootcert in DATABASE_URL.")
	}
	return nil
}

// libpqNoFile is a path that cannot exist (its parent is not a directory),
// which libpq reads as "no root certificate".
const libpqNoFile = "/dev/null/bonfire-no-root.crt"

// Every PG* variable the backup worker sees is either applied through pgx
// (connection and certificate settings, passed to the tools explicitly),
// passed on unchanged because libpq reads it the same way, or refused.
// Unknown PG* names are refused too, so no setting can reach only one side.
var (
	backupAppliedEnv = []string{"PGHOST", "PGPORT", "PGDATABASE", "PGUSER", "PGPASSWORD", "PGPASSFILE", "PGSSLMODE", "PGSSLROOTCERT",
		"PGSSLCERT", "PGSSLKEY", "PGCONNECT_TIMEOUT", "PGAPPNAME"}
	// Only settings DATABASE_URL cannot carry (see backupAllowedKeys), so the
	// environment is their single source for pgx and libpq alike.
	backupForwardedEnv = []string{"PGREQUIREAUTH", "PGCHANNELBINDING"}
)

// backupEnvironment applies that policy to the given variable names and
// returns the settings passed on to pg_dump and pg_restore.
func backupEnvironment(names []string, getenv func(string) string) ([]string, error) {
	var forwarded []string
	for _, name := range names {
		if !strings.HasPrefix(name, "PG") || getenv(name) == "" {
			continue
		}
		switch {
		case slices.Contains(backupAppliedEnv, name):
		case slices.Contains(backupForwardedEnv, name):
			forwarded = append(forwarded, name+"="+getenv(name))
		default:
			return nil, fmt.Errorf("The environment sets %s, which the backup tools cannot apply in the same way as the worker.", name)
		}
	}
	return forwarded, nil
}

// backupToolEnv is everything pg_dump and pg_restore receive besides the
// connection target: the passed-on variables and the TLS settings.
func backupToolEnv(cfg *pgx.ConnConfig, databaseURL, certDir string, getenv func(string) string, names []string) ([]string, error) {
	forwarded, err := backupEnvironment(names, getenv)
	if err != nil {
		return nil, err
	}
	tlsEnv, err := backupClientTLS(cfg, databaseURL, certDir, getenv)
	if err != nil {
		return nil, err
	}
	env := append(forwarded, tlsEnv...)
	// pgx has no GSS encryption; libpq would prefer it whenever a Kerberos
	// credential is available, bypassing the TLS policy above.
	env = append(env, "PGGSSENCMODE=disable")
	// Values as pgx resolved them, where DATABASE_URL overrides the
	// environment; libpq would only see the environment.
	if cfg.ConnectTimeout > 0 {
		env = append(env, fmt.Sprintf("PGCONNECT_TIMEOUT=%d", max(1, int(cfg.ConnectTimeout.Round(time.Second).Seconds()))))
	}
	if name := cfg.RuntimeParams["application_name"]; name != "" {
		env = append(env, "PGAPPNAME="+name)
	}
	slices.Sort(env)
	return env, nil
}

// environmentNames lists the process's environment variable names.
func environmentNames() []string {
	var names []string
	for _, kv := range os.Environ() {
		if name, _, ok := strings.Cut(kv, "="); ok && name != "" {
			names = append(names, name)
		}
	}
	return names
}

// pinBackupRoot gives the tools a private copy of the root certificate as
// pgx loaded it at start, and pgx confirms the copy. The tools then trust the
// same CAs as the worker's connection until a restart, even if the
// configured file is replaced meanwhile. The copy goes into a new directory
// with a random name under parent (the worker's state: its root file system
// is read-only), made only when there is a root, so nothing an earlier start
// or anyone else left is reused. The caller removes that directory at exit.
func pinBackupRoot(cfg *pgx.ConnConfig, env []string, parent string) ([]string, string, error) {
	out := slices.Clone(env)
	dir := ""
	for i, v := range out {
		root, ok := strings.CutPrefix(v, "PGSSLROOTCERT=")
		if !ok || root == libpqNoFile || root == "system" {
			continue
		}
		raw, err := os.ReadFile(root) // #nosec G304 G703 -- the operator's own PGSSLROOTCERT, not request input
		if err != nil {
			return nil, "", err
		}
		if err = os.MkdirAll(parent, 0o700); err != nil {
			return nil, "", err
		}
		if dir, err = os.MkdirTemp(parent, ".tls-"); err != nil {
			return nil, "", err
		}
		pinned := filepath.Join(dir, "root.crt")
		if err = os.WriteFile(pinned, raw, 0o600); err == nil && samePgxRoots(cfg, pinned) != nil { // #nosec G703 -- fixed name in the directory created just above
			err = errors.New("The root certificate changed while the backup worker started. Start it again.")
		}
		if err != nil {
			return nil, "", errors.Join(err, os.RemoveAll(dir))
		}
		out[i] = "PGSSLROOTCERT=" + pinned
	}
	return out, dir, nil
}

// backupAppRoles are the application's database roles. A restore needs both
// before pg_restore applies the archive's grants, and promotion gives both
// CONNECT; configureRuntime gives them their login.
var backupAppRoles = []string{"bonfire_runtime", "bonfire_disclosure"}

var backupTLSStrength = map[string]int{"disable": 0, "allow": 1, "prefer": 2, "require": 3, "verify-ca": 4, "verify-full": 5}

// pgxTLSMode reads the effective sslmode back from a parsed pgx configuration
// (pgconn/config.go configTLS in v5.14). sslsni sets ServerName in every mode,
// so only InsecureSkipVerify and VerifyPeerCertificate mark verification.
func pgxTLSMode(cfg *pgx.ConnConfig) string {
	plainFallback, tlsFallback := false, false
	for _, f := range cfg.Fallbacks {
		if f.TLSConfig == nil {
			plainFallback = true
		} else {
			tlsFallback = true
		}
	}
	switch {
	case cfg.TLSConfig == nil && !tlsFallback:
		return "disable"
	case cfg.TLSConfig == nil:
		return "allow"
	case plainFallback:
		return "prefer"
	case !cfg.TLSConfig.InsecureSkipVerify:
		return "verify-full"
	case cfg.TLSConfig.VerifyPeerCertificate != nil:
		return "verify-ca"
	default:
		return "require"
	}
}

// clientCertDir finds the default certificate directory the way pgconn v5.14
// and libpq do: %APPDATA%\postgresql on Windows, otherwise ~/.postgresql
// with the home directory from os.UserHomeDir, not the account database.
// samePgxRoots confirms the result against pgx at run time.
func clientCertDir() string {
	if runtime.GOOS == "windows" {
		if appData := os.Getenv("APPDATA"); appData != "" {
			return filepath.Join(appData, "postgresql")
		}
		return ""
	}
	if home, err := os.UserHomeDir(); err == nil {
		return filepath.Join(home, ".postgresql")
	}
	return ""
}
