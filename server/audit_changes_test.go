package main

import (
	"context"
	"encoding/json"
	"errors"
	"strconv"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestAuditChangesForEventBookings(t *testing.T) {
	f := newTxFixture(t)
	call := func(fn endpoint, path string, body any) any {
		t.Helper()
		out, err := f.request(t.Context(), fn, path, body)
		if err != nil {
			t.Fatalf("%s: %v", path, err)
		}
		return out
	}
	const day = "2319-08-04"
	const private = "synthetic-private-audit-canary"
	// The removal reason is its own value, so the explanation invariant
	// (checkExplanationsConfined) can tell it apart from the entry's text.
	const reason = "synthetic-private-removal-reason"
	year := call(f.app.years, "/api/years", fiscalYear{Name: "Change audit fixture", Starts: day, Ends: day}).(fiscalYear)
	f.event = call(f.app.events, "/api/events", event{Name: "Audit test event", Starts: day, Ends: day, Year: year.ID}).(event).ID
	path := "/api/online?event=" + f.event
	book := func(cents int64) op {
		return op{ID: uuid(), Target: uuid(), Kind: "income", Data: data{Label: private, Date: day, Note: private, Amount: amount(cents)}}
	}
	first, second := book(1000), book(700)
	// A UUID can contain a sequence that also matches the IBAN privacy filter.
	first.Target = "ab123456-b7d9-44dc-b9a4-6889f41d846d"
	batch := request{Ops: []op{first, second}}
	call(f.app.syncEvent, path, batch)
	call(f.app.syncEvent, path, batch)
	tail := call(f.app.manage, "/api/manage", map[string]string{"Action": "audit"}).([]map[string]any)
	foundReference := false
	for _, row := range tail {
		if row["subject"] == first.Target {
			foundReference = true
		}
	}
	if !foundReference {
		t.Fatal("Workspace audit lost a valid entity UUID containing an IBAN-like fragment")
	}
	if got := f.value("SELECT count(*)::text FROM audit WHERE event=$1 AND entity_type='entries' AND action='CREATE'", f.event); got != "2" {
		t.Fatalf("Two bookings and an idempotent retry produced %s creation records", got)
	}
	for _, entry := range []op{first, second} {
		if got := f.value("SELECT username FROM audit WHERE event=$1 AND entity_type='entries' AND subject=$2 AND action='CREATE'", f.event, entry.Target); got != "leitung" {
			t.Fatalf("Wrong session actor on booking creation: %q", got)
		}
	}
	remove := map[string]any{
		"Action": "remove", "Event": f.event, "Target": first.Target, "Revision": 1,
		"Request": uuid(), "Reason": reason,
	}
	call(f.app.changeEventEntry, "/api/events/entries", remove)
	call(f.app.changeEventEntry, "/api/events/entries", remove)
	// Read the persisted record directly. Masking only the HTTP response would
	// leave secrets in database archives and privileged SQL queries.
	var changes map[string]struct {
		Old json.RawMessage `json:"old_value"`
		New json.RawMessage `json:"new_value"`
	}
	raw := f.value("SELECT changes::text FROM audit WHERE event=$1 AND subject=$2 AND entity_type='entries' AND action='DELETE' AND username='leitung' AND at IS NOT NULL", f.event, first.Target)
	if err := json.Unmarshal([]byte(raw), &changes); err != nil {
		t.Fatal(err)
	}
	if v := changes["data.Amount"]; string(v.Old) != "1000" || string(v.New) != "null" {
		t.Fatal("Deletion lost the old amount or the absent new value")
	}
	if f.value("SELECT EXISTS(SELECT FROM audit a WHERE a.event=$1 AND strpos(to_jsonb(a)::text,$2)>0)::text", f.event, reason) == "true" {
		t.Fatal("The audit row exposed the removal reason")
	}
	if f.value("SELECT EXISTS(SELECT FROM audit a WHERE a.event=$1 AND strpos(to_jsonb(a)::text,$2)>0)::text", f.event, private) == "true" {
		t.Fatal("Private booking text persisted in the audit log")
	}
	// A feed with only new-format records would miss the nullable JSON column
	// on older semantic events. Both must survive the same pgx projection.
	items := call(f.app.adminAudit, "/api/admin/audit?event="+f.event, nil).(map[string]any)["rows"].([]auditEntry)
	var legacy, structured bool
	var decisionID int64
	for _, item := range items {
		if item.EntityType == "" && (len(item.Changes) == 0 || string(item.Changes) == "null") {
			legacy = true
		}
		if item.EntityType == "entries" && item.Subject == first.Target && item.Action == "DELETE" {
			var deleted map[string]struct {
				Old json.RawMessage `json:"old_value"`
				New json.RawMessage `json:"new_value"`
			}
			if err := json.Unmarshal(item.Changes, &deleted); err != nil || string(deleted["data.Amount"].Old) != "1000" || string(deleted["data.Amount"].New) != "null" {
				t.Fatalf("the feed lost the deletion diff: %s, %v", item.Changes, err)
			}
			structured = true
		}
		if item.HasDecision {
			if decisionID != 0 {
				t.Fatal("Retrying removal duplicated the private decision evidence")
			}
			decisionID = item.ID
		}
	}
	if !legacy || !structured {
		t.Fatal("Audit API must return both semantic events and structured entity changes")
	}
	export := call(f.app.adminAudit, "/api/admin/audit/export?event="+f.event, map[string]string{}).(map[string]string)["csv"]
	if strings.Contains(export, private) || !strings.Contains(export, "data.Amount") {
		t.Fatal("CSV lost the field changes or exposed private text")
	}
	if decisionID == 0 {
		t.Fatal("The removal lost its protected explanation")
	}
	reviewPath := "/api/admin/audit/decision?id=" + strconv.FormatInt(decisionID, 10)
	if got := call(f.app.adminDecision, reviewPath, nil).(map[string]string)["explanation"]; got != reason {
		t.Fatal("The authorised reviewer did not receive the removal explanation")
	}
	checkPrivateDecisionAccess(t, f, reviewPath, decisionID)
	checkDecisionSeal(t, f, decisionID)
}

func auditReaderSession(t *testing.T, f *transactionFixture) string {
	t.Helper()
	reader := "decision-" + uuid()
	readerCookie := secret()
	for _, stmt := range []struct {
		sql  string
		args []any
	}{
		{"INSERT INTO users(name,password,role) VALUES($1,'unused','Read')", []any{reader}},
		{"INSERT INTO grants_event(username,event) VALUES($1,$2)", []any{reader, f.event}},
		{"INSERT INTO sessions(token,username,expires) VALUES($1,$2,now()+interval '1 hour')", []any{hash(readerCookie), reader}},
	} {
		if _, err := f.owner.Exec(t.Context(), stmt.sql, stmt.args...); err != nil {
			t.Fatal(err)
		}
	}
	return readerCookie
}

func checkPrivateDecisionAccess(t *testing.T, f *transactionFixture, reviewPath string, decisionID int64) {
	t.Helper()
	f.cookie = auditReaderSession(t, f)
	if _, err := f.request(t.Context(), f.app.adminDecision, reviewPath, nil); err == nil {
		t.Fatal("Workspace reader could open private decision evidence")
	} else {
		var p problem
		if !errors.As(err, &p) || p.code != 403 {
			t.Fatalf("Unexpected access denial: %v", err)
		}
	}
	out, err := f.request(t.Context(), f.app.adminAudit, "/api/admin/audit?event="+f.event, nil)
	if err != nil {
		t.Fatal(err)
	}
	scoped := out.(map[string]any)["rows"].([]auditEntry)
	seen := false
	for _, item := range scoped {
		if item.HasDecision {
			t.Fatal("Reader received private decision metadata")
		}
		seen = seen || item.ID == decisionID
	}
	if !seen {
		t.Fatal("Reader lost the public row of a decision in a granted workspace")
	}
}

func checkDecisionSeal(t *testing.T, f *transactionFixture, decisionID int64) {
	t.Helper()
	tx, err := f.owner.Begin(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(context.Background())
	matches := func() bool {
		t.Helper()
		var ok bool
		err := tx.QueryRow(t.Context(), `SELECT s.digest=audit_row_hash(coalesce(prior.digest,''::bytea),s.lane,s.position,a,s.history_limit,s.has_operation)
			FROM audit a JOIN audit_seals s ON s.audit_id=a.id LEFT JOIN audit_seals prior ON prior.lane=s.lane AND prior.position=s.position-1
			WHERE a.id=$1`, decisionID).Scan(&ok)
		if err != nil {
			t.Fatal(err)
		}
		return ok
	}
	if !matches() {
		t.Fatal("The decision seal did not validate at creation")
	}
	if _, err := tx.Exec(t.Context(), "UPDATE decision_evidence SET explanation='Changed evidence' WHERE audit_id=$1", decisionID); err != nil {
		t.Fatal(err)
	}
	if matches() {
		t.Fatal("A privileged change to the explanation did not break its seal")
	}
	if _, err := tx.Exec(t.Context(), "DELETE FROM decision_evidence WHERE audit_id=$1", decisionID); err != nil {
		t.Fatal(err)
	}
	if matches() {
		t.Fatal("Deleting the explanation did not break its seal")
	}
}

func TestAuditChangesAreAtomicAndPrivate(t *testing.T) {
	f := newTxFixture(t)
	ctx := t.Context()
	tx, err := f.owner.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(context.Background())
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := tx.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	check := func(message, sql string, args ...any) {
		t.Helper()
		var ok bool
		if err := tx.QueryRow(ctx, sql, args...).Scan(&ok); err != nil || !ok {
			t.Fatalf("%s (query error: %v)", message, err)
		}
	}
	// Every new table needs either a row-level audit policy or a documented
	// reason for exclusion. Match the actual enabled trigger and event mask,
	// so merely naming a trigger doesn't give a table coverage.
	var uncovered []string
	err = tx.QueryRow(ctx, `SELECT coalesce(array_agg(r.relname::text ORDER BY r.relname),'{}'::text[])
		 FROM pg_class r WHERE r.relnamespace='public'::regnamespace AND r.relkind IN ('r','p')
		   AND r.relname <> ALL($1::text[])
		   AND NOT EXISTS(SELECT FROM pg_trigger t WHERE t.tgrelid=r.oid AND NOT t.tgisinternal
		      AND t.tgfoid='public.capture_audit_change()'::regprocedure
		      AND t.tgtype=29 AND t.tgenabled IN ('O','A'))`, []string{
		"audit", "audit_seals", "audit_chain_heads", "migrations", "backup_installation",
		"journal_history", "price_history", "decision_evidence", // Append-only evidence, covered by its parent's seal.
		"audit_checks",          // What checks of the log found; a row per check would lengthen the log.
		"bank_lines",            // Each request names its statement's last day; a line names two entries and their amount.
		"bank_statements",       // As above.
		"book_figures",          // What the books added up to at the last change.
		"book_checks",           // What checks of the books found; a row per night would lengthen the log and ask for a backup.
		"news_seen",             // A reading mark of the page, no change to the books or to access.
		"own_tasks",             // Every step of a task is a line of its own; it holds no figure.
		"receipt_requests",      // Every step of a request is a line of its own at its booking.
		"sign_in_picture_files", // The picture itself; sign_in_pictures audits the digest that names it.
		"sign_ins",              // Each is a line of the log already, which leaves the device out.
		"waiting_receipt_files", // The file itself; waiting_receipts audits its receipt.
		"login_attempt_windows", "otp_failures", "login_challenges", "password_changes", "passkey_challenges", "mfa_enrollments",
	}).Scan(&uncovered)
	if err != nil || len(uncovered) != 0 {
		t.Fatalf("Tables without classified audit coverage: %v (query error: %v)", uncovered, err)
	}
	const private = "synthetic-private-regression-marker"
	exec("SELECT set_config('bonfire.actor','leitung',true)")
	eventID, entryID := uuid(), uuid()
	exec("INSERT INTO events(id,name,starts,ends) VALUES($1,'Audit fixture','2319-08-05','2319-08-05')", eventID)
	doc := map[string]any{
		"Date": "2319-08-05", "Amount": 0, "Label": private, "Note": private, "Address": private,
		"Fields": map[string]string{"birth": private, private: private}, private: private,
	}
	exec("INSERT INTO entries(event,id,revision,kind,data) VALUES($1,$2,1,'expense',$3)", eventID, entryID, doc)
	exec("UPDATE entries SET data=data WHERE event=$1 AND id=$2", eventID, entryID)
	check("No-op wrote a change record", "SELECT count(*)=1 FROM audit WHERE event=$1 AND entity_type='entries' AND subject=$2", eventID, entryID)
	exec("UPDATE entries SET data=jsonb_set(data,'{Amount}','400') WHERE event=$1 AND id=$2", eventID, entryID)
	check("Update must include only the changed field and preserve zero",
		`SELECT changes='{"data.Amount":{"old_value":0,"new_value":400}}'::jsonb FROM audit
		 WHERE event=$1 AND entity_type='entries' AND subject=$2 AND action='UPDATE'`, eventID, entryID)
	exec("SAVEPOINT uncommitted_edit")
	exec("UPDATE entries SET data=jsonb_set(data,'{Amount}','800') WHERE event=$1 AND id=$2", eventID, entryID)
	exec("ROLLBACK TO SAVEPOINT uncommitted_edit")
	check("Rolled back change remained in the log", "SELECT count(*)=1 FROM audit WHERE event=$1 AND entity_type='entries' AND subject=$2 AND action='UPDATE'", eventID, entryID)
	check("Sensitive free-text field names or values were copied to audit",
		"SELECT NOT EXISTS(SELECT FROM audit a WHERE a.event=$1 AND strpos(to_jsonb(a)::text,$2)>0)", eventID, private)
	// A technical identifier can still be personally identifying, especially
	// one from an import. It must remain stable for correlation without
	// copying an email, credential hash or a recovery secret into the log.
	userID := private + "@example.invalid"
	exec("INSERT INTO users(name,password,role) VALUES($1,$2,'Read')", userID, private)
	exec("UPDATE users SET password=$2,display_name=$2 WHERE name=$1", userID, private+"-changed")
	check("Credentials or email identifiers were retained verbatim",
		"SELECT NOT EXISTS(SELECT FROM audit a WHERE entity_type='users' AND strpos(to_jsonb(a)::text,$1)>0)", private)
	check("Changing only protected values must remain auditable",
		`SELECT EXISTS(SELECT FROM audit a WHERE a.entity_type='users' AND a.action='UPDATE' AND changes ? 'password'
		       AND changes->'password'='{"old_value":"***REDACTED***","new_value":"***REDACTED***"}'::jsonb
		       AND a.username='leitung')`)
	exec("UPDATE users SET otp_secret=$2 WHERE name=$1", userID, private+"-mfa")
	credentialID := uuid()
	exec(`INSERT INTO passkeys(id,username,rp_id,name,credential_id,credential)
	      VALUES($1,$2,'localhost',$3,convert_to($3,'UTF8'),jsonb_build_object('metadata',$3::text))`,
		credentialID, userID, private)
	check("Passkey creation must have a receipt without credential material or encoded device ID",
		`SELECT action='CREATE' AND strpos(to_jsonb(a)::text,$2)=0 AND strpos(to_jsonb(a)::text,encode(convert_to($2,'UTF8'),'hex'))=0
		 FROM audit a WHERE entity_type='passkeys' AND subject=$1`, credentialID, private)
	check("Runtime role can alter an existing audit row",
		"SELECT NOT has_any_column_privilege('bonfire_runtime','public.audit','UPDATE') AND NOT has_table_privilege('bonfire_runtime','public.audit','DELETE')")
	check("Runtime role can directly create a trusted field diff",
		"SELECT NOT has_column_privilege('bonfire_runtime','public.audit','changes','INSERT') AND NOT has_column_privilege('bonfire_runtime','public.audit','entity_type','INSERT')")
	check("Runtime role can read plaintext decision evidence outside the audited disclosure",
		`SELECT NOT has_column_privilege('bonfire_runtime','public.decision_evidence','explanation','SELECT')
		    AND has_column_privilege('bonfire_runtime','public.decision_evidence','audit_id','SELECT')
		    AND NOT has_function_privilege('bonfire_runtime','public.disclose_decision_explanation(bigint,bytea)','EXECUTE')
		    AND has_function_privilege('bonfire_disclosure','public.disclose_decision_explanation(bigint,bytea)','EXECUTE')
		    AND NOT has_function_privilege('public','public.disclose_decision_explanation(bigint,bytea)','EXECUTE')
		    AND has_function_privilege('bonfire_runtime','public.audit_row_hash(bytea,text,bigint,audit,bigint,boolean)','EXECUTE')
		    AND NOT has_function_privilege('public','public.audit_row_hash(bytea,text,bigint,audit,bigint,boolean)','EXECUTE')`)
	check("Application roles hold an elevated attribute or may create temporary tables",
		`SELECT NOT EXISTS(SELECT FROM pg_roles WHERE rolname IN ('bonfire_runtime','bonfire_disclosure')
		        AND (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls))
		    AND NOT has_database_privilege('bonfire_runtime',current_database(),'TEMPORARY')
		    AND NOT has_database_privilege('bonfire_disclosure',current_database(),'TEMPORARY')`)
	for name, pool := range map[string]*pgxpool.Pool{"runtime": f.app.db, "disclosure": f.app.disclosure} {
		var logging string
		if err := pool.QueryRow(t.Context(), "SELECT current_setting('log_parameter_max_length')||'/'||current_setting('log_parameter_max_length_on_error')").Scan(&logging); err != nil || logging != "0/0" {
			t.Fatalf("the %s role logs bind values: %q, %v", name, logging, err)
		}
	}
	if f.app.disclosure.Config().ConnConfig.DefaultQueryExecMode != pgx.QueryExecModeExec {
		t.Fatal("the disclosure pool may send the session digest as statement text")
	}
	// The function itself requires a live administrator session token; a
	// forged or a reader's token is refused whatever the transaction says.
	exec("INSERT INTO users(name,password,role) VALUES('forged-reader','unused','Read')")
	exec("INSERT INTO sessions(token,username,expires) VALUES(sha256(convert_to('reader-token','UTF8')),'forged-reader',now()+interval '1 hour')")
	for _, token := range []string{"not-a-session", "reader-token"} {
		exec("SAVEPOINT forged_viewer")
		exec("SELECT set_config('bonfire.actor','leitung',true)")
		_, err = tx.Exec(ctx, "SELECT disclose_decision_explanation(1,sha256(convert_to($1,'UTF8')))", token)
		var refused *pgconn.PgError
		if !errors.As(err, &refused) || refused.Message != "only an active administrator session can view decision explanations" {
			t.Fatalf("token %q: disclosure gave %v", token, err)
		}
		exec("ROLLBACK TO SAVEPOINT forged_viewer")
	}
	// Hash modified in-memory records. Never edit an existing audit row to
	// verify that its structured evidence participates in the seal.
	exec("SET CONSTRAINTS audit_seal IMMEDIATE")
	check("Changing only the structured diff must invalidate the seal",
		`SELECT audit_row_hash(coalesce(p.digest,''::bytea),s.lane,s.position,a,s.history_limit,s.has_operation)=s.digest
		    AND audit_row_hash(coalesce(p.digest,''::bytea),s.lane,s.position,
		        jsonb_populate_record(a,'{"changes":{}}'),s.history_limit,s.has_operation)<>s.digest
		 FROM audit a JOIN audit_seals s ON s.audit_id=a.id
		 LEFT JOIN audit_seals p ON p.lane=s.lane AND p.position=s.position-1
		 WHERE a.event=$1 AND a.subject=$2 AND a.entity_type='entries' AND a.action='UPDATE'`, eventID, entryID)
	// A failed audit insert must also veto the financial write. The temporary
	// database constraint and all test records disappear on outer rollback.
	exec("ALTER TABLE audit ADD CONSTRAINT fixture_reject_update CHECK (action <> 'UPDATE') NOT VALID")
	exec("SAVEPOINT failed_audit")
	_, err = tx.Exec(ctx, "UPDATE entries SET data=jsonb_set(data,'{Amount}','900') WHERE event=$1 AND id=$2", eventID, entryID)
	var pgErr *pgconn.PgError
	if !errors.As(err, &pgErr) || pgErr.ConstraintName != "fixture_reject_update" {
		t.Fatalf("Expected rejection by the audit constraint, got %v", err)
	}
	exec("ROLLBACK TO SAVEPOINT failed_audit")
	check("A rejected audit write partially changed the financial record",
		"SELECT data->>'Amount'='400' FROM entries WHERE event=$1 AND id=$2", eventID, entryID)
}
