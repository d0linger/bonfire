package main

import (
	"context"
	"crypto/hmac"
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"os"
	"strconv"
)

// disclosurePassword derives the bonfire_disclosure password from the
// runtime password. PostgreSQL keeps only SCRAM verifiers of both, so SQL run
// through the runtime connection cannot obtain it, while migrate and the app
// derive it from the secret they already hold.
func disclosurePassword(runtime string) string {
	mac := hmac.New(sha256.New, []byte(runtime))
	mac.Write([]byte("bonfire disclosure role v1"))
	return hex.EncodeToString(mac.Sum(nil))
}

// scramVerifier returns a PostgreSQL SCRAM-SHA-256 verifier (RFC 5802/7677
// as stored in pg_authid), so ALTER ROLE never carries the password itself
// and statement logs cannot keep it.
func scramVerifier(password string, iterations int) (string, error) {
	salt := make([]byte, 16)
	if _, err := rand.Read(salt); err != nil {
		return "", err
	}
	salted, err := pbkdf2.Key(sha256.New, password, salt, iterations, sha256.Size)
	if err != nil {
		return "", err
	}
	mac := func(message string) []byte {
		h := hmac.New(sha256.New, salted)
		h.Write([]byte(message))
		return h.Sum(nil)
	}
	stored := sha256.Sum256(mac("Client Key"))
	b64 := base64.StdEncoding.EncodeToString
	return fmt.Sprintf("SCRAM-SHA-256$%d:%s$%s:%s", iterations, b64(salt), b64(stored[:]), b64(mac("Server Key"))), nil
}

// printableASCII reports whether a password needs no SASLprep, so a
// verifier computed here matches what PostgreSQL checks at login.
func printableASCII(s string) bool {
	for _, c := range s {
		if c < 0x20 || c > 0x7e {
			return false
		}
	}
	return true
}

// setRolePassword stores a role's password as a SCRAM verifier with the
// server's configured work factor (scram_iterations, 4096 by default).
func setRolePassword(ctx context.Context, tx pgx.Tx, role, password string) error {
	var setting string
	if err := tx.QueryRow(ctx, "SELECT coalesce(current_setting('scram_iterations', true), '4096')").Scan(&setting); err != nil {
		return err
	}
	iterations, err := strconv.Atoi(setting)
	if err != nil || iterations < 1 {
		iterations = 4096
	}
	verifier, err := scramVerifier(password, iterations)
	if err != nil {
		return err
	}
	var sql string
	if err := tx.QueryRow(ctx, "SELECT format('ALTER ROLE %I LOGIN PASSWORD %L',$1::text,$2::text)", role, verifier).Scan(&sql); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, sql); err != nil {
		return fmt.Errorf("Could not set the password of %s.", role)
	}
	return nil
}

// appRoleLogging pins parameter logging off for both application roles, so
// bind values (personal data, session digests) never reach the server log,
// whatever the server-wide settings. log_parameter_max_length needs superuser
// or the SET privilege on it (PostgreSQL 15+); without either, the operator
// sets it (rollout notes).
const appRoleLogging = `DO $$
DECLARE
    r text;
BEGIN
    FOREACH r IN ARRAY ARRAY['bonfire_runtime','bonfire_disclosure'] LOOP
        EXECUTE format('ALTER ROLE %I SET log_parameter_max_length_on_error = 0', r);
        IF current_setting('server_version_num')::int >= 150000 THEN
            IF has_parameter_privilege('log_parameter_max_length','SET') THEN
                EXECUTE format('ALTER ROLE %I SET log_parameter_max_length = 0', r);
            END IF;
        END IF;
    END LOOP;
END $$`

// disclosurePoolConfig derives the disclosure pool from the runtime pool's
// configuration. Its statements use the extended protocol (QueryExecModeExec,
// one round trip, also behind a transaction pooler), so the session digest
// always travels as a bind value and never as statement text, whatever
// default_query_exec_mode DATABASE_URL selects.
func disclosurePoolConfig(runtime *pgxpool.Config, runtimePassword string) *pgxpool.Config {
	runtime.MaxConns = 2
	runtime.ConnConfig.User = "bonfire_disclosure"
	runtime.ConnConfig.Password = disclosurePassword(runtimePassword)
	runtime.ConnConfig.DefaultQueryExecMode = pgx.QueryExecModeExec
	return runtime
}

func configureRuntime(ctx context.Context, pool *pgxpool.Pool) error {
	password := os.Getenv("BONFIRE_DB_PASSWORD")
	// Before the variables were renamed, BONFIRE_DB_PASSWORD held the owner's
	// password. A file that still has it there must not hand the owner's
	// secret to the runtime role.
	if len(password) < 24 || password == pool.Config().ConnConfig.Password {
		return errors.New("A separate runtime password is required.")
	}
	// Role passwords are stored as verifiers computed here, which requires
	// printable ASCII; the password then never appears in a SQL statement.
	if !printableASCII(password) {
		return errors.New("BONFIRE_DB_PASSWORD must use printable ASCII characters only.")
	}
	tx, err := pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if _, err = tx.Exec(ctx, "SELECT pg_advisory_xact_lock(751024)"); err != nil {
		return err
	}
	if _, err = tx.Exec(ctx, "DO $$ BEGIN IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='bonfire_runtime') THEN CREATE ROLE bonfire_runtime LOGIN NOSUPERUSER NOCREATEROLE NOCREATEDB; END IF; END $$"); err != nil {
		return err
	}
	if err = setRolePassword(ctx, tx, "bonfire_runtime", password); err != nil {
		return err
	}
	// Decision explanations are disclosed only through this role, which can
	// do nothing but call the disclosure function.
	if _, err = tx.Exec(ctx, "DO $$ BEGIN IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='bonfire_disclosure') THEN CREATE ROLE bonfire_disclosure LOGIN NOSUPERUSER NOCREATEROLE NOCREATEDB NOINHERIT; END IF; END $$"); err != nil {
		return err
	}
	if err = setRolePassword(ctx, tx, "bonfire_disclosure", disclosurePassword(password)); err != nil {
		return err
	}
	if _, err = tx.Exec(ctx, appRoleLogging); err != nil {
		return err
	}
	if _, err = tx.Exec(ctx, runtimeGrants); err != nil {
		return err
	}
	if _, err = tx.Exec(ctx, appRoleLimits); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// appRoleLimits keeps both application roles unprivileged even when they
// existed before this build: the attributes are reset only where one is set,
// so an owner without superuser rights still migrates an ordinary
// installation. The application uses no temporary tables, so only the
// database owner and superusers keep creating them.
const appRoleLimits = `DO $$
DECLARE
    r text;
BEGIN
    FOR r IN SELECT rolname FROM pg_roles
        WHERE rolname IN ('bonfire_runtime','bonfire_disclosure')
          AND (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls) LOOP
        EXECUTE format('ALTER ROLE %I NOSUPERUSER NOCREATEROLE NOCREATEDB NOREPLICATION NOBYPASSRLS', r);
    END LOOP;
    EXECUTE format('REVOKE TEMPORARY ON DATABASE %I FROM PUBLIC, bonfire_runtime, bonfire_disclosure', current_database());
END $$`

const runtimeGrants = `REVOKE CREATE ON SCHEMA public FROM PUBLIC;
 GRANT USAGE ON SCHEMA public TO bonfire_runtime;
 GRANT SELECT ON ALL TABLES IN SCHEMA public TO bonfire_runtime;
 GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO bonfire_runtime;
 GRANT EXECUTE ON FUNCTION record_audit_decision(uuid,text,text,text,text) TO bonfire_runtime;
 REVOKE INSERT ON audit FROM bonfire_runtime;
 GRANT INSERT(username,action,subject,event,actor_device) ON audit TO bonfire_runtime;
 GRANT INSERT ON users,events,fiscal_years,grants_event,devices,entries,operations,originals,sessions,recovery_codes,event_closures,period_closures,directory,journal_history,print_log,donation_reports,donation_report_steps,donation_refs,donation_transmissions,price_history TO bonfire_runtime;
 GRANT UPDATE ON entries,events,devices,directory TO bonfire_runtime;
 GRANT UPDATE(name,starts,ends,closed,budget,budget_revision) ON fiscal_years TO bonfire_runtime;
 GRANT UPDATE(state,protocol,protocol_at) ON donation_transmissions TO bonfire_runtime;
 GRANT INSERT,UPDATE,DELETE ON login_attempt_windows TO bonfire_runtime;
 GRANT INSERT,UPDATE,DELETE ON otp_failures TO bonfire_runtime;
 GRANT INSERT,UPDATE ON fire_accounts,fire_year_counts TO bonfire_runtime;
 GRANT INSERT ON fire_account_links TO bonfire_runtime;
 GRANT INSERT,UPDATE ON wallet_catalog TO bonfire_runtime;
 GRANT INSERT,UPDATE,DELETE ON contact_merges TO bonfire_runtime;
 GRANT INSERT,UPDATE(kept,merged_at),DELETE ON contact_merge_links TO bonfire_runtime;
 GRANT INSERT ON event_catalog_wallets TO bonfire_runtime;
 GRANT INSERT ON wallet_batch_receipts,wallet_receipt_revisions,event_booking_revisions,event_result_revisions TO bonfire_runtime;
 REVOKE INSERT, UPDATE ON event_records FROM bonfire_runtime;
 GRANT UPDATE(deleted_at,fiscal_year) ON event_records TO bonfire_runtime;
 GRANT DELETE ON fiscal_years TO bonfire_runtime;
 GRANT INSERT, DELETE, UPDATE(remaining) ON login_challenges TO bonfire_runtime;
 GRANT UPDATE(otp_secret,otp_last,display_name,login_alias,password,role,active,password_change_required,account_revision,last_login_at,deleted_at,access_until,factor_due,factor_chosen) ON users TO bonfire_runtime;
 GRANT INSERT, DELETE ON password_changes, mfa_enrollments, passkeys, passkey_challenges TO bonfire_runtime;
 GRANT UPDATE(token,expires) ON sessions TO bonfire_runtime;
 GRANT UPDATE(credential,last_used_at) ON passkeys TO bonfire_runtime;
 GRANT UPDATE(outcome) ON operations TO bonfire_runtime;
 GRANT UPDATE(reopened_at,reopened_by,reopened_reason) ON period_closures TO bonfire_runtime;
 GRANT INSERT ON entry_removals,balance_checks,audit_checks TO bonfire_runtime;
 GRANT INSERT, UPDATE(at,release,program,chains,figures), DELETE ON book_figures TO bonfire_runtime;
 GRANT INSERT, UPDATE(decided_at,decided_by) ON book_checks TO bonfire_runtime;
 GRANT UPDATE(returned) ON entry_removals TO bonfire_runtime;
 GRANT INSERT, UPDATE(number,revision,printed_by,printed_at) ON slip_prints TO bonfire_runtime;
GRANT INSERT, UPDATE(choice,digest,changed_at) ON sign_in_pictures TO bonfire_runtime;
GRANT INSERT, DELETE ON sign_in_picture_files TO bonfire_runtime;
GRANT INSERT, UPDATE(minutes,second_step,receipt_links,changed_at) ON session_policy TO bonfire_runtime;
 GRANT INSERT, UPDATE(note), DELETE ON waiting_receipts TO bonfire_runtime;
 GRANT INSERT ON waiting_receipt_files TO bonfire_runtime;
 GRANT INSERT, UPDATE(event,entry), DELETE ON receipt_requests TO bonfire_runtime;
 GRANT INSERT, UPDATE(revision,audited_on,auditors,place,result,note,compared,asked,settled), DELETE ON cash_audits TO bonfire_runtime;
 GRANT INSERT, UPDATE(report_group,recorded_by,recorded_at), DELETE ON report_groups TO bonfire_runtime;
 GRANT INSERT, UPDATE(event,entry,proof,reason,recorded_by,recorded_at), DELETE ON own_receipts TO bonfire_runtime;
 GRANT INSERT, UPDATE(event,entry), DELETE ON booking_questions TO bonfire_runtime;
 GRANT INSERT, UPDATE(purpose,amount,revision), DELETE ON earmarked_funds TO bonfire_runtime;
 GRANT INSERT, UPDATE(task,due,yearly,done_on,done_due,revision), DELETE ON own_tasks TO bonfire_runtime;
 GRANT INSERT, UPDATE(account,booked_in,entry,reason,recorded_by,recorded_at), DELETE ON bank_lines TO bonfire_runtime;
 GRANT INSERT, UPDATE(since,until,marks,recorded_by,recorded_at) ON bank_statements TO bonfire_runtime;
 GRANT INSERT, UPDATE(edition) ON news_seen TO bonfire_runtime;
 GRANT INSERT, UPDATE(seen), DELETE ON sign_ins TO bonfire_runtime;
 GRANT DELETE ON sessions,recovery_codes,grants_event TO bonfire_runtime;
 REVOKE SELECT ON decision_evidence FROM bonfire_runtime;
 GRANT SELECT(audit_id) ON decision_evidence TO bonfire_runtime;
 REVOKE EXECUTE ON FUNCTION disclose_decision_explanation(bigint,bytea) FROM bonfire_runtime;
 GRANT USAGE ON SCHEMA public TO bonfire_disclosure;
 GRANT EXECUTE ON FUNCTION disclose_decision_explanation(bigint,bytea) TO bonfire_disclosure;
 REVOKE ALL ON FUNCTION audit_row_hash(bytea,text,bigint,audit,bigint,boolean) FROM PUBLIC;
 GRANT EXECUTE ON FUNCTION audit_row_hash(bytea,text,bigint,audit,bigint,boolean) TO bonfire_runtime;`
