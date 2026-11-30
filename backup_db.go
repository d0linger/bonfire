package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

const backupHome = "/var/lib/bonfire-backup"
const backupKeyDirectory = "/var/lib/bonfire-key"
const backupKeyPath = backupKeyDirectory + "/backup.key"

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
	h := sha256.New()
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
	for _, table := range append(tables, "originals") {
		rows, err := tx.Query(ctx, "SELECT sha256(convert_to(to_jsonb(r)::text,'UTF8')) FROM "+pgx.Identifier{table}.Sanitize()+" r ORDER BY 1")
		if err != nil {
			return m, err
		}
		if _, err := io.WriteString(h, table); err != nil {
			rows.Close()
			return m, err
		}
		for rows.Next() {
			var sum []byte
			if err = rows.Scan(&sum); err != nil {
				rows.Close()
				return m, err
			}
			h.Write(sum)
		}
		if err = rows.Err(); err != nil {
			return m, err
		}
	}
	m.DataHash = hex.EncodeToString(h.Sum(nil))
	return m, nil
}

func (b *backupWorker) pgTool(ctx context.Context, name, dbname string, args ...string) error {
	var cmd *exec.Cmd
	switch name {
	case "pg_dump":
		cmd = exec.CommandContext(ctx, "pg_dump", args...) // #nosec G204 -- internal pg_dump options only, credentials are supplied via the environment.
	case "pg_restore":
		cmd = exec.CommandContext(ctx, "pg_restore", args...) // #nosec G204 -- internal options and a private staging file, no shell.
	default:
		return errors.New("unsupported PostgreSQL client")
	}
	cmd.Env = []string{"PATH=" + os.Getenv("PATH"), "PGHOST=" + b.db.Host, "PGPORT=" + fmt.Sprint(b.db.Port), "PGUSER=" + b.db.User, "PGPASSWORD=" + b.db.Password, "PGDATABASE=" + dbname, "PGCLIENTENCODING=UTF8"}
	tlsEnv, err := backupClientTLS(os.Getenv("DATABASE_URL"), clientHomeDir(), os.Getenv)
	if err != nil {
		return err
	}
	cmd.Env = append(cmd.Env, tlsEnv...)
	if err := cmd.Run(); err != nil {
		return errors.New(name + " failed")
	}
	return nil
}

func (b *backupWorker) makeArchive(ctx context.Context, db, target string) (string, string, error) {
	c, err := b.connect(ctx, db)
	if err != nil {
		return "", "", err
	}
	defer c.Close(ctx)
	tx, err := c.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return "", "", err
	}
	defer tx.Rollback(ctx)
	var schema int
	if err = tx.QueryRow(ctx, "SELECT max(version) FROM migrations").Scan(&schema); err != nil {
		return "", "", err
	}
	m, err := stateManifest(ctx, tx, schema)
	if err != nil {
		return "", "", err
	}
	m.Created = time.Now().UTC().Format(time.RFC3339Nano)
	var snap string
	if err = tx.QueryRow(ctx, "SELECT pg_export_snapshot()").Scan(&snap); err != nil {
		return "", "", err
	}
	dir, err := os.MkdirTemp(b.backupScratchRoot(), ".job-")
	if err != nil {
		return "", "", err
	}
	defer os.RemoveAll(dir)
	dump := filepath.Join(dir, "db.dump")
	if err = b.pgTool(ctx, "pg_dump", db, "--format=custom", "--snapshot="+snap, "--file="+dump); err != nil {
		return "", "", err
	}
	if err = tx.Commit(ctx); err != nil {
		return "", "", err
	}
	input, err := os.OpenInRoot(dir, "db.dump")
	if err != nil {
		return "", "", err
	}
	defer input.Close()
	name := "bonfire-" + time.Now().UTC().Format("20060102T150405Z") + "-" + uuid() + ".dump.enc"
	sealed, err := os.MkdirTemp(b.storageRoot(), ".job-")
	if err != nil {
		return "", "", err
	}
	defer os.RemoveAll(sealed)
	tmp := filepath.Join(sealed, name)
	// The sealed file stays on the backup volume so publication uses an atomic rename.
	out, err := os.OpenFile(tmp, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600) // #nosec G304 -- server-generated UUID filename inside MkdirTemp.
	if err != nil {
		return "", "", err
	}
	fingerprint := sha256.New()
	if err = sealBackup(input, io.MultiWriter(out, fingerprint), b.key, m); err == nil {
		err = out.Sync()
	}
	cerr := out.Close()
	if err != nil {
		return "", "", err
	}
	if cerr != nil {
		return "", "", cerr
	}
	if target == "s3" {
		err = b.putS3(ctx, name, tmp)
	} else {
		err = os.Rename(tmp, filepath.Join(b.storageRoot(), name))
		if err == nil {
			var dir *os.File
			dir, err = os.Open(b.storageRoot())
			if err == nil {
				err = errors.Join(dir.Sync(), dir.Close())
			}
		}
	}
	return name, hex.EncodeToString(fingerprint.Sum(nil)), err
}

func (b *backupWorker) backupScratchRoot() string {
	if path := os.Getenv("BONFIRE_BACKUP_SCRATCH"); path != "" {
		return path
	}
	return b.storageRoot()
}

func dbIdent(name string) string { return pgx.Identifier{name}.Sanitize() }

func (b *backupWorker) stage(ctx context.Context, target, name string) (string, backupManifest, string, error) {
	src, err := b.openArchive(ctx, target, name)
	if err != nil {
		return "", backupManifest{}, "", err
	}
	defer src.Close()
	return b.stageArchive(ctx, src, nil)
}

func (b *backupWorker) stageArchive(ctx context.Context, src io.Reader, authorization *restoreAuthorization) (string, backupManifest, string, error) {
	var m backupManifest
	dir, err := os.MkdirTemp(b.backupScratchRoot(), ".job-")
	if err != nil {
		return "", m, "", err
	}
	defer os.RemoveAll(dir)
	plain := filepath.Join(dir, "candidate.dump")
	file, err := os.OpenFile(plain, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600) // #nosec G304 -- fixed filename inside worker-owned MkdirTemp.
	if err != nil {
		return "", m, "", err
	}
	fingerprint := sha256.New()
	m, err = unsealBackup(io.TeeReader(src, fingerprint), file, b.key)
	cerr := file.Close()
	if err != nil {
		return "", m, "", err
	}
	if cerr != nil {
		return "", m, "", cerr
	}
	if authorization != nil && (authorization.Installation != m.Installation || authorization.SHA256 != hex.EncodeToString(fingerprint.Sum(nil))) {
		return "", m, "", errors.New("The restore authorization does not match the archive")
	}
	admin, err := b.connect(ctx, "postgres")
	if err != nil {
		return "", m, "", err
	}
	defer admin.Close(ctx)
	if authorization != nil {
		if _, err = admin.Exec(ctx, "DO $$ BEGIN IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='bonfire_runtime') THEN CREATE ROLE bonfire_runtime NOLOGIN; END IF; END $$"); err != nil {
			return "", m, "", err
		}
	}
	db := "bf_probe_" + strings.ReplaceAll(uuid(), "-", "")
	// Exclude normal clients from scratch databases before loading private backup data.
	if _, err = admin.Exec(ctx, "CREATE DATABASE "+dbIdent(db)+" TEMPLATE template0 CONNECTION LIMIT 0"); err != nil {
		return "", m, "", err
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
		return "", m, "", err
	}
	if _, err = admin.Exec(ctx, "ALTER DATABASE "+dbIdent(db)+" CONNECTION LIMIT -1"); err != nil {
		return "", m, "", err
	}
	restoreArgs := []string{"--exit-on-error", "--single-transaction", "--no-owner"}
	if authorization != nil {
		// Roles and grants are installation policy, not part of an isolated data verification.
		restoreArgs = append(restoreArgs, "--no-acl")
	}
	restoreArgs = append(restoreArgs, "--dbname="+db, plain)
	if err = b.pgTool(ctx, "pg_restore", db, restoreArgs...); err != nil {
		return "", m, "", err
	}
	restored, err := b.connect(ctx, db)
	if err != nil {
		return "", m, "", err
	}
	defer restored.Close(ctx)
	var v int
	if err = restored.QueryRow(ctx, "SELECT max(version) FROM migrations").Scan(&v); err != nil {
		return "", m, "", err
	}
	files, err := migrations.ReadDir("migrations")
	if err != nil || v < 21 || v > len(files) {
		return "", m, "", errors.New("Schema version mismatch. Test the restore with a matching BONFIRE version.")
	}
	for i := 1; i <= v; i++ {
		raw, err := migrations.ReadFile(fmt.Sprintf("migrations/%03d.sql", i))
		if err != nil {
			return "", m, "", err
		}
		var digest string
		if err = restored.QueryRow(ctx, "SELECT digest FROM migrations WHERE version=$1", i).Scan(&digest); err != nil {
			return "", m, "", err
		}
		if digest != migrationHash(raw, false) && digest != migrationHash(raw, true) {
			return "", m, "", errors.New("Migration verification mismatch.")
		}
	}
	tx, err := restored.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead})
	if err != nil {
		return "", m, "", err
	}
	defer tx.Rollback(ctx)
	// Verify the sealed manifest against the original schema before upgrading
	// the isolated candidate. Its fingerprint stays bound to the uploaded bytes.
	check, err := stateManifest(ctx, tx, v)
	if err != nil {
		return "", m, "", err
	}
	if m.Installation != "" && (m.Installation != check.Installation || m.DataHash != check.DataHash || m.Years != check.Years || m.Workspaces != check.Workspaces || m.Entries != check.Entries || m.Originals != check.Originals) {
		return "", m, "", errors.New("The checksums or financial records differ from the backup manifest.")
	}
	if m.Installation == "" {
		check.Installation = ""
		m = check
	}
	if v < len(files) {
		for version := v + 1; version <= len(files); version++ {
			if err = applyUpgrade(ctx, tx, version, fmt.Sprintf("migrations/%03d.sql", version)); err != nil {
				return "", m, "", err
			}
		}
	}
	if authorization != nil || v < len(files) {
		if _, err = tx.Exec(ctx, runtimeGrants); err != nil {
			return "", m, "", err
		}
	}
	if err = tx.Commit(ctx); err != nil {
		return "", m, "", err
	}
	keep = true
	return db, m, hex.EncodeToString(fingerprint.Sum(nil)), nil
}

type swapJournal struct {
	Original, Staged uint32
	FallbackDB, User string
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

// storedJournalActor maps the operational names that older workers wrote to
// swap journals and pending receipts to their legacy audit identities. It
// runs in Go because a restored database may predate migration 041.
func storedJournalActor(actor string) string {
	if actor == "System" || actor == "Operator" {
		return "legacy/" + actor
	}
	return actor
}

func (b *backupWorker) recoverSwap(ctx context.Context, c *pgx.Conn) error {
	// Startup and replacement connections must serialize journal recovery with live jobs.
	var locked bool
	if err := c.QueryRow(ctx, "SELECT pg_try_advisory_lock(751036)").Scan(&locked); err != nil {
		return err
	}
	if !locked {
		return errors.New("another backup job holds the recovery lock")
	}
	path := filepath.Join(b.storageRoot(), ".swap.json")
	data, err := os.ReadFile(path) // #nosec G304 -- fixed backupHome/.swap.json, never a request path.
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return err
	}
	var j swapJournal
	if err = json.Unmarshal(data, &j); err != nil {
		return err
	}
	var oid uint32
	if err = c.QueryRow(ctx, "SELECT oid FROM pg_database WHERE datname=$1", b.db.Database).Scan(&oid); err != nil {
		return err
	}
	if oid != j.Original && oid != j.Staged {
		return errors.New("Could not verify the database identity after restore.")
	}
	if _, err = c.Exec(ctx, "ALTER DATABASE "+dbIdent(b.db.Database)+" ALLOW_CONNECTIONS true"); err != nil {
		return err
	}
	if oid == j.Staged {
		dest, err := b.connect(ctx, b.db.Database)
		if err != nil {
			return errors.Join(errRestoreUnconfirmed, err)
		}
		defer dest.Close(ctx)
		// The restored database may predate migration 041, so map journal
		// actors from older workers here instead of in a database function.
		if _, err = dest.Exec(ctx, "INSERT INTO audit(username,action,subject) SELECT $1,'Wiederherstellung übernommen',$2 WHERE NOT EXISTS(SELECT FROM audit WHERE action='Wiederherstellung übernommen' AND subject=$2)", storedJournalActor(j.User), j.FallbackDB); err != nil {
			return errors.Join(errRestoredPending, err)
		}
	}
	if oid == j.Staged {
		if err := os.Remove(path); err != nil {
			return errors.Join(errRestoredPending, err)
		}
		return nil
	}
	return os.Remove(path)
}

func (b *backupWorker) promote(ctx context.Context, c *pgx.Conn, stage, user string, m backupManifest) (result error) {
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
	if m.Installation == "" || m.Installation != lineage {
		return errors.New("This backup belongs to another installation or uses a legacy format. Restore is blocked.")
	}
	dest, err := b.connect(ctx, stage)
	if err != nil {
		return err
	}
	err = pgx.BeginFunc(ctx, dest, func(tx pgx.Tx) error {
		if err := setAuditActor(ctx, tx, user); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, "DELETE FROM sessions; DELETE FROM password_changes; DELETE FROM login_challenges; DELETE FROM mfa_enrollments; DELETE FROM passkey_challenges; UPDATE devices SET secret=sha256(uuid_send(gen_random_uuid())) WHERE NOT online_actor")
		return err
	})
	err = errors.Join(err, dest.Close(ctx))
	if err != nil {
		return err
	}
	prev := "bf_rollback_" + strings.ReplaceAll(uuid(), "-", "")
	j := swapJournal{User: user, FallbackDB: prev}
	err = c.QueryRow(ctx, "SELECT a.oid,b.oid FROM pg_database a,pg_database b WHERE a.datname=$1 AND b.datname=$2", live, stage).Scan(&j.Original, &j.Staged)
	if err != nil {
		return err
	}
	if err = b.saveBackupJSON(".swap.json", j); err != nil {
		return err
	}
	// Crash recovery reopens the original or records the committed swap by OID.
	defer func() {
		clean, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		control := c
		if control.IsClosed() {
			fresh, err := b.connect(clean, "postgres")
			if err != nil {
				result = errors.Join(result, err)
				return
			}
			defer fresh.Close(clean)
			control = fresh
		}
		result = errors.Join(result, b.recoverSwap(clean, control))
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
		if err := setAuditActor(ctx, tx, user); err != nil {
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
	if _, err = tx.Exec(ctx, "GRANT CONNECT ON DATABASE "+dbIdent(live)+" TO bonfire_runtime"); err != nil {
		return err
	}
	if _, err = tx.Exec(ctx, "ALTER DATABASE "+dbIdent(live)+" CONNECTION LIMIT -1"); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// backupClientTLS gives pg_dump and pg_restore the TLS policy that pgx
// resolves for DATABASE_URL, so the backup tools never connect less securely
// than the worker. pgx and libpq resolve connection settings differently, so
// only a defined set is translated, completely: sslmode (or ssl=true),
// sslrootcert (including system), sslcert and sslkey from the connection
// string, then the matching PGSSL* variables, then the ~/.postgresql files.
// Any other TLS source, such as a connection service or a key passphrase,
// is refused, so a mismatch stops the worker instead of weakening backups.
// BONFIRE_BACKUP_PGSSLMODE remains an explicit override.
func backupClientTLS(databaseURL, home string, getenv func(string) string) ([]string, error) {
	settings := map[string]string{}
	if u, err := url.Parse(databaseURL); err == nil && (u.Scheme == "postgres" || u.Scheme == "postgresql") {
		for k, v := range u.Query() {
			settings[k] = v[len(v)-1]
		}
	} else {
		settings = keywordSettings(databaseURL)
	}
	unsupported := func(source string) error {
		return fmt.Errorf("DATABASE_URL or the environment sets %s, which the backup tools cannot apply. Use only sslmode, sslrootcert, sslcert and sslkey.", source)
	}
	for _, key := range []string{"service", "sslpassword", "sslcrl", "sslcrldir", "sslsni", "sslnegotiation", "sslcertmode", "sslkeylogfile", "requiressl"} {
		if _, ok := settings[key]; ok {
			return nil, unsupported(key)
		}
	}
	for _, name := range []string{"PGSERVICE", "PGSERVICEFILE", "PGSSLPASSWORD", "PGSSLCRL", "PGSSLCRLDIR", "PGSSLSNI", "PGSSLNEGOTIATION", "PGSSLCERTMODE", "PGREQUIRESSL"} {
		if getenv(name) != "" {
			return nil, unsupported(name)
		}
	}
	if settings["sslmode"] == "" && strings.EqualFold(settings["ssl"], "true") {
		settings["sslmode"] = "require"
	}
	setting := func(key, name string) string {
		if v := settings[key]; v != "" {
			return v
		}
		return getenv(name)
	}
	mode := setting("sslmode", "PGSSLMODE")
	if override := getenv("BONFIRE_BACKUP_PGSSLMODE"); override != "" {
		mode = override
	}
	values := map[string]string{
		"PGSSLROOTCERT": setting("sslrootcert", "PGSSLROOTCERT"),
		"PGSSLCERT":     setting("sslcert", "PGSSLCERT"),
		"PGSSLKEY":      setting("sslkey", "PGSSLKEY"),
	}
	// System roots imply full verification in pgx and libpq alike.
	if values["PGSSLROOTCERT"] == "system" {
		if mode == "" {
			mode = "verify-full"
		}
		if mode != "verify-full" {
			return nil, errors.New("sslrootcert=system requires sslmode=verify-full.")
		}
	}
	if mode == "" {
		mode = "prefer"
	}
	if !slices.Contains([]string{"disable", "allow", "prefer", "require", "verify-ca", "verify-full"}, mode) {
		return nil, fmt.Errorf("The sslmode %q is not supported for backups.", mode)
	}
	exists := func(path string) bool {
		_, err := os.Stat(path)
		return path != "" && err == nil
	}
	// As pgconn's defaults: root.crt alone, the client pair only when both exist.
	if home != "" {
		dir := filepath.Join(home, ".postgresql")
		if root := filepath.Join(dir, "root.crt"); values["PGSSLROOTCERT"] == "" && exists(root) {
			values["PGSSLROOTCERT"] = root
		}
		cert, key := filepath.Join(dir, "postgresql.crt"), filepath.Join(dir, "postgresql.key")
		if values["PGSSLCERT"] == "" && values["PGSSLKEY"] == "" && exists(cert) && exists(key) {
			values["PGSSLCERT"], values["PGSSLKEY"] = cert, key
		}
	}
	// libpq accepts "system" only with verify-full. For CA-only verification
	// use the system bundle file, without adding hostname verification.
	if values["PGSSLROOTCERT"] == "" && mode == "verify-full" {
		values["PGSSLROOTCERT"] = "system"
	}
	if values["PGSSLROOTCERT"] == "" && mode == "verify-ca" {
		for _, bundle := range systemCABundles {
			if exists(bundle) {
				values["PGSSLROOTCERT"] = bundle
				break
			}
		}
		if values["PGSSLROOTCERT"] == "" {
			return nil, errors.New("sslmode=verify-ca needs sslrootcert or a system CA bundle file.")
		}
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

var backupTLSStrength = map[string]int{"disable": 0, "allow": 1, "prefer": 2, "require": 3, "verify-ca": 4, "verify-full": 5}

// checkBackupTLS compares the backup tools' mode with the policy pgx resolved
// for the worker's own connection. Whatever way the connection string is
// written, the tools must not be weaker than the worker.
func checkBackupTLS(cfg *pgx.ConnConfig, env []string) error {
	mode, root := "", ""
	for _, v := range env {
		if m, ok := strings.CutPrefix(v, "PGSSLMODE="); ok {
			mode = m
		}
		if r, ok := strings.CutPrefix(v, "PGSSLROOTCERT="); ok {
			root = r
		}
	}
	// libpq and pgx both verify the CA for require when a root certificate is set.
	if mode == "require" && root != "" {
		mode = "verify-ca"
	}
	plainFallback, tlsFallback := false, false
	for _, f := range cfg.Fallbacks {
		if f.TLSConfig == nil {
			plainFallback = true
		} else {
			tlsFallback = true
		}
	}
	worker := "prefer"
	switch {
	case cfg.TLSConfig == nil && !tlsFallback:
		worker = "disable"
	case cfg.TLSConfig == nil:
		worker = "allow"
	case plainFallback:
		worker = "prefer"
	case !cfg.TLSConfig.InsecureSkipVerify:
		worker = "verify-full"
	case cfg.TLSConfig.VerifyPeerCertificate != nil:
		worker = "verify-ca"
	default:
		worker = "require"
	}
	if backupTLSStrength[mode] < backupTLSStrength[worker] {
		return fmt.Errorf("The backup tools would connect with sslmode=%s, weaker than the worker's %s. Check DATABASE_URL and BONFIRE_BACKUP_PGSSLMODE.", mode, worker)
	}
	return nil
}

// clientHomeDir finds the ~/.postgresql directory the way pgconn v5.13 does:
// from $HOME through os.UserHomeDir, not from the account database.
func clientHomeDir() string {
	home, _ := os.UserHomeDir()
	return home
}

var systemCABundles = []string{"/etc/ssl/certs/ca-certificates.crt", "/etc/pki/tls/certs/ca-bundle.crt", "/etc/ssl/cert.pem"}

// keywordSettings parses a libpq keyword/value connection string: spaces may
// surround "=", and a value may be single-quoted with backslash escapes.
func keywordSettings(s string) map[string]string {
	out := map[string]string{}
	i := 0
	skip := func() {
		for i < len(s) && strings.ContainsRune(" \t\r\n", rune(s[i])) {
			i++
		}
	}
	for {
		skip()
		if i >= len(s) {
			return out
		}
		start := i
		for i < len(s) && s[i] != '=' && !strings.ContainsRune(" \t\r\n", rune(s[i])) {
			i++
		}
		key := s[start:i]
		skip()
		if i >= len(s) || s[i] != '=' {
			return out
		}
		i++
		skip()
		var value strings.Builder
		if i < len(s) && s[i] == '\'' {
			for i++; i < len(s) && s[i] != '\''; i++ {
				if s[i] == '\\' && i+1 < len(s) {
					i++
				}
				value.WriteByte(s[i])
			}
			i++
		} else {
			for ; i < len(s) && !strings.ContainsRune(" \t\r\n", rune(s[i])); i++ {
				if s[i] == '\\' && i+1 < len(s) {
					i++
				}
				value.WriteByte(s[i])
			}
		}
		out[key] = value.String()
	}
}
