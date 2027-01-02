package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"maps"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// A canceled statement models the database connection disappearing before the
// command reaches PostgreSQL. Cleanup uses the original context and can roll back.
type interruptedQuery struct {
	at, seen    int
	interrupted bool
	// What goes on elsewhere before the first statement after the interruption.
	meanwhile func()
}
type interruptionKey struct{}

func (interruptionKey) TraceQueryStart(ctx context.Context, conn *pgx.Conn, q pgx.TraceQueryStartData) context.Context {
	ctx = storeTracer{}.TraceQueryStart(ctx, conn, q)
	plan, _ := ctx.Value(interruptionKey{}).(*interruptedQuery)
	if plan == nil || strings.EqualFold(q.SQL, "rollback") {
		return ctx
	}
	if plan.interrupted && plan.meanwhile != nil {
		plan.meanwhile()
		plan.meanwhile = nil
	}
	plan.seen++
	if plan.seen != plan.at {
		return ctx
	}
	plan.interrupted = true
	stopped, cancel := context.WithCancel(ctx)
	cancel()
	return stopped
}
func (interruptionKey) TraceQueryEnd(context.Context, *pgx.Conn, pgx.TraceQueryEndData) {}

type transactionFixture struct {
	t             *testing.T
	owner         *pgxpool.Pool
	app           *app
	cookie, event string
	// reads: the account only reads, so it asks for no donor data.
	reads bool
}

// Fingerprint rows, including audit, operation sequence, journal and balances.
// PostgreSQL sequences may advance on rollback. They convey no business state.
func (f *transactionFixture) snapshot() map[string]string {
	f.t.Helper()
	rows, err := f.owner.Query(f.t.Context(), "SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename")
	if err != nil {
		f.t.Fatal(err)
	}
	names, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		f.t.Fatal(err)
	}
	// All tests share this database, and every interrupted statement compares
	// it: one query gives each table's row count and a checksum of its rows.
	parts := make([]string, 0, len(names))
	for i, name := range names {
		parts = append(parts, fmt.Sprintf("SELECT %d AS table_index, count(*)::text||' '||coalesce(sum(hashtextextended(r::text,0)),0) AS state FROM %s AS r", i, pgx.Identifier{name}.Sanitize()))
	}
	result, err := f.owner.Query(f.t.Context(), strings.Join(parts, " UNION ALL "))
	if err != nil {
		f.t.Fatal(err)
	}
	defer result.Close()
	state := map[string]string{}
	for result.Next() {
		var i int
		var value string
		if err := result.Scan(&i, &value); err != nil {
			f.t.Fatal(err)
		}
		state[names[i]] = value
	}
	if result.Err() != nil {
		f.t.Fatal(result.Err())
	}
	return state
}

func newTxFixture(t *testing.T) *transactionFixture {
	t.Helper()
	port := os.Getenv("BONFIRE_TEST_PGPORT")
	if port == "" {
		t.Skip("Use ops/test-transactions.ps1 to exercise real PostgreSQL transactions")
	}
	n, err := strconv.ParseUint(port, 10, 16)
	if err != nil || n == 0 {
		t.Fatal("Invalid disposable database port")
	}
	// The document renderer is built at the repository root, as it sits in
	// the image's working directory; the app starts it from there.
	t.Chdir("..")
	cfg, err := pgxpool.ParseConfig("postgres://postgres@127.0.0.1/bonfire_tx_tests?sslmode=disable")
	if err != nil {
		t.Fatal(err)
	}
	cfg.ConnConfig.Port = uint16(n)
	cfg.ConnConfig.Password = os.Getenv("BONFIRE_TEST_PGPASSWORD")
	owner, err := pgxpool.NewWithConfig(t.Context(), cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(owner.Close)
	t.Setenv("BONFIRE_ADMIN_PASSWORD", digestHex([]byte("synthetic transaction administrator:"+cfg.ConnConfig.Password)))
	// The suites sign in as the account older installations have.
	t.Setenv("BONFIRE_ADMIN_USERNAME", "leitung")
	t.Setenv("BONFIRE_DB_PASSWORD", secret())
	// What the backup worker runs when it starts.
	if err := migrateDatabase(t.Context(), owner); err != nil {
		t.Fatal(err)
	}
	runtime := cfg.Copy()
	runtime.ConnConfig.User = "bonfire_runtime"
	runtime.ConnConfig.Password = os.Getenv("BONFIRE_DB_PASSWORD")
	runtime.ConnConfig.Tracer = interruptionKey{}
	db, err := pgxpool.NewWithConfig(t.Context(), runtime)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(db.Close)
	cookie := secret()
	if _, err := owner.Exec(t.Context(), "INSERT INTO sessions(token,username,expires) VALUES($1,'leitung',now()+interval '1 hour')", hash(cookie)); err != nil {
		t.Fatal(err)
	}
	totp, err := newTOTPStorage([]byte("synthetic-test-key-32-bytes-long"))
	if err != nil {
		t.Fatal(err)
	}
	// As in main: the limiter commits on its own small pool, so a request
	// waiting on an account lock can never starve the limiter it needs.
	limitConfig := db.Config()
	limitConfig.MaxConns = 2
	loginLimits, err := pgxpool.NewWithConfig(t.Context(), limitConfig)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(loginLimits.Close)
	disclosure, err := pgxpool.NewWithConfig(t.Context(), disclosurePoolConfig(db.Config(), os.Getenv("BONFIRE_DB_PASSWORD")))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(disclosure.Close)
	return &transactionFixture{t: t, owner: owner, app: &app{db: db, loginLimits: loginLimits, disclosure: disclosure, totp: totp, attempts: map[string]int{}, verificationSlots: make(chan struct{}, 4), lockSlots: make(chan struct{}, lockSlotCount(db.Config().MaxConns))}, cookie: cookie}
}

func (f *transactionFixture) request(ctx context.Context, fn endpoint, path string, body any) (any, error) {
	f.t.Helper()
	raw, err := json.Marshal(body)
	if err != nil {
		f.t.Fatal(err)
	}
	method := "POST"
	if body == nil {
		method = "GET"
	}
	r := httptest.NewRequestWithContext(ctx, method, path, bytes.NewReader(raw))
	r.AddCookie(&http.Cookie{Name: "bonfire_session", Value: f.cookie})
	r.Header.Set("X-Bonfire-Event", f.event)
	if !f.reads {
		r.Header.Set("X-Bonfire-Donor", "true")
	}
	return fn(ctx, httptest.NewRecorder(), r)
}

// Interrupt each individual DB operation, then retry the identical request.
// A failed booking or access change must leave all persisted state intact.
// One that changed something has noted it, as a failure after that must not
// be answered with "nothing was changed".
func (f *transactionFixture) atomic(fn endpoint, path string, body any) any {
	f.t.Helper()
	return f.atomicWithBody(fn, path, func() any { return body })
}

func (f *transactionFixture) atomicWithBody(fn endpoint, path string, body func() any) any {
	f.t.Helper()
	before := f.snapshot()
	for boundary := 1; boundary < 300; boundary++ {
		plan := &interruptedQuery{at: boundary}
		ctx := watchStores(context.WithValue(f.t.Context(), interruptionKey{}, plan))
		result, err := f.request(ctx, fn, path, body())
		if !plan.interrupted {
			if err != nil {
				f.t.Fatalf("%s failed after %d verified rollback boundaries: %v", path, boundary-1, err)
			}
			if sent := ctx.Value(storeKey{}).(*atomic.Bool); !sent.Load() && !maps.Equal(before, f.snapshot()) {
				f.t.Fatalf("%s changed something without noting it", path)
			}
			return result
		}
		if err == nil {
			f.t.Fatalf("%s accepted interrupted statement %d", path, boundary)
		}
		after := f.snapshot()
		for name, was := range before {
			if after[name] != was {
				f.t.Fatalf("%s changed %s after interruption at statement %d", path, name, boundary)
			}
		}
	}
	f.t.Fatal("Too many database operations for a single test request")
	return nil
}

func (f *transactionFixture) value(query string, args ...any) string {
	f.t.Helper()
	var s string
	if err := f.owner.QueryRow(f.t.Context(), query, args...).Scan(&s); err != nil {
		f.t.Fatal(err)
	}
	return s
}

// The fingerprint sees a single changed field, also where two rows only swap it,
// and is the same again once the change is taken back.
func TestSnapshotSeesAChangedField(t *testing.T) {
	f := newTxFixture(t)
	year := f.atomic(f.app.years, "/api/years", fiscalYear{Name: "Synthetic snapshot", Starts: "2769-01-01", Ends: "2769-12-31"}).(fiscalYear)
	for _, name := range []string{"Synthetic A", "Synthetic B"} {
		f.atomic(f.app.events, "/api/events", event{Name: name, Year: year.ID, Starts: year.Starts, Ends: year.Ends})
	}
	const swap = `UPDATE events SET name=CASE name WHEN 'Synthetic A' THEN 'Synthetic B' ELSE 'Synthetic A' END WHERE fiscal_year=$1 AND name LIKE 'Synthetic _'`
	before := f.snapshot()["event_records"]
	for _, changed := range []bool{true, false} {
		if _, err := f.owner.Exec(t.Context(), swap, year.ID); err != nil {
			t.Fatal(err)
		}
		if got := f.snapshot()["event_records"]; (got != before) != changed {
			t.Fatalf("fingerprint %s after %s, changed want %t", got, before, changed)
		}
	}
}

func TestTransactionalRecovery(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	const date = "2077-05-01"
	year := f.atomic(a.years, "/api/years", fiscalYear{Name: "Synthetic year", Starts: date, Ends: "2077-06-01"}).(fiscalYear)
	ledger := f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", year.ID)
	oldYear := eventDetails{Name: year.Name, Starts: year.Starts, Ends: year.Ends}
	newYear := oldYear
	newYear.Name = "Renamed year"
	f.atomic(a.editYear, "/api/years/edit", map[string]any{"Year": year.ID, "Previous": oldYear, "Updated": newYear})
	if got := f.value("SELECT name FROM fiscal_years WHERE id=$1", year.ID); got != newYear.Name {
		t.Fatal(got)
	}
	fest := f.atomic(a.events, "/api/events", event{Name: "Spring fair", Starts: date, Ends: date, Year: year.ID}).(event)
	f.event = fest.ID
	post := "/api/online?event=" + fest.ID
	movement := func(kind, label string, cents int64) op {
		return op{ID: uuid(), Target: uuid(), Kind: kind, Data: data{Label: label, Date: date, Amount: amount(cents)}}
	}
	income := movement("income", "Club contribution", 12345)
	expense := movement("expense", "Catering", 345)
	f.atomic(a.syncEvent, post, request{Ops: []op{income, expense}})
	if got := f.value("SELECT sum(CASE WHEN kind='expense' THEN -(data->>'Amount')::int ELSE (data->>'Amount')::int END)::text FROM entries WHERE event=$1", fest.ID); got != "12000" {
		t.Fatal(got)
	}
	move := map[string]any{"Action": "move", "Event": fest.ID, "Target": income.Target, "Destination": ledger, "Request": uuid(), "Revision": 1, "Reason": "Filed in the wrong workspace"}
	f.atomic(a.changeEventEntry, "/api/events/entries", move)
	if got := f.value("SELECT count(*)::text FROM entries WHERE event=$1 AND kind='income' AND data->>'Amount'='12345'", ledger); got != "1" {
		t.Fatal(got)
	}
	f.atomic(a.changeEventEntry, "/api/events/entries", map[string]any{"Action": "remove", "Event": fest.ID, "Target": expense.Target, "Request": uuid(), "Revision": 1, "Reason": "Invoice canceled"})
	f.atomic(a.deleteEvent, "/api/events/delete", map[string]any{"Event": fest.ID})
	if got := f.value("SELECT count(*)::text FROM events WHERE id=$1", fest.ID); got != "0" {
		t.Fatal(got)
	}
	f.event = ledger
	f.atomic(a.syncEvent, "/api/online?event="+ledger, request{Ops: []op{movement("opening", "Cash on hand", 0), movement("actual", "Verified cash", 12345)}})
	period := movement("period", "Reporting month", 0)
	period.Data.To = date
	f.atomic(a.syncEvent, "/api/online?event="+ledger, request{Ops: []op{period}})
	manage := func(action, target, reason string) any {
		return f.atomic(a.manage, "/api/manage", map[string]string{"Action": action, "Target": target, "Reason": reason})
	}
	manage("period-close", period.Target, "")
	prior := manage("prior", "2077-05-02", "").(priorPeriod)
	if prior.Actuals[""] != 12345 {
		t.Fatalf("Closing snapshot lost the cash count: %v", prior.Actuals)
	}
	f.checkPeriodSource(prior.ID, true)
	manage("period-open", period.Target, "Supplier invoice arrived late")
	reopenID := f.value("SELECT id::text FROM audit WHERE event=$1 AND subject=$2 AND action LIKE 'Periode wieder geöffnet:%' ORDER BY id DESC LIMIT 1", ledger, period.Target)
	detail, err := f.request(t.Context(), a.adminDecision, "/api/admin/audit/decision?id="+reopenID, nil)
	if err != nil || detail.(map[string]string)["explanation"] != "Supplier invoice arrived late" {
		t.Fatalf("Period reopening lost its protected explanation: %v", err)
	}
	if f.value("SELECT coalesce(reopened_reason,'') FROM period_closures WHERE id=$1", prior.ID) != "" {
		t.Fatal("Period closure exposes a duplicate of the private explanation")
	}
	f.checkPeriodSource(prior.ID, false)
	f.atomic(a.syncEvent, "/api/online?event="+ledger, request{Action: "Geschäftsjahr abschließen"})
	if got := f.value("SELECT closed::text FROM fiscal_years WHERE id=$1", year.ID); got != "true" {
		t.Fatal(got)
	}
	f.checkYearCarry(ledger)
	f.event = ledger
	f.atomic(a.manage, "/api/manage", map[string]string{"Action": "year-reopen", "Reason": "New supporting document"})
	f.checkFinanceAdministration(year.ID, ledger)
	f.checkReadModels(ledger, year.ID)
	f.checkAccessChanges(ledger)
	f.checkHistoricalRecords(year.ID, date)
	f.checkPaymentRules(year.ID, date)
	f.checkDocumentsAndImport(year.ID, date)
	f.checkInstallationProfile(year.ID, date)
	f.checkWalletCatalog(year.ID, date)
	f.checkWalletBatches(year.ID, date)
	f.checkMigrationIntegrity()
	f.checkBackupDB()
	f.checkSelfService()
	f.checkExplanationsConfined()
	f.checkAppStart()
}

// Explanations recorded for decisions exist only in the protected store: no
// other table holds their text, whichever path recorded them. This guards the
// whole class of copies into shared data (entry notes, contact fields, ...).
func (f *transactionFixture) checkExplanationsConfined() {
	t := f.t
	rows, err := f.owner.Query(t.Context(), "SELECT explanation FROM decision_evidence WHERE length(explanation)>=12")
	if err != nil {
		t.Fatal(err)
	}
	explanations, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		t.Fatal(err)
	}
	if len(explanations) < 5 {
		t.Fatalf("only %d recorded explanations to check", len(explanations))
	}
	tables, err := f.owner.Query(t.Context(), "SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename<>'decision_evidence'")
	if err != nil {
		t.Fatal(err)
	}
	names, err := pgx.CollectRows(tables, pgx.RowTo[string])
	if err != nil {
		t.Fatal(err)
	}
	for _, table := range names {
		// The needle uses the same JSON escaping as the row text.
		found := f.value(`SELECT coalesce(string_agg(e,' | '),'') FROM unnest($1::text[]) AS e
			WHERE EXISTS (SELECT FROM `+pgx.Identifier{table}.Sanitize()+` r
			WHERE strpos(to_jsonb(r)::text, trim(both '"' from to_jsonb(e)::text))>0)`, explanations)
		if found != "" {
			t.Errorf("table %s holds decision explanations: %s", table, found)
		}
	}
}
func (f *transactionFixture) checkFinanceAdministration(year, ledger string) {
	t, a := f.t, f.app
	account := func(body any) any { return f.atomic(a.fireAccounts, "/api/fire-accounts", body) }
	manage := func(body any) any { return f.atomic(a.manage, "/api/manage", body) }
	initialCount := len(account(nil).(map[string]any)["accounts"].([]fireAccount))
	id := account(map[string]string{"Action": "create", "Name": "Festival reserve"}).(string)
	account(map[string]any{"Action": "edit", "ID": id, "Name": "Events reserve", "Active": true, "Revision": 1})
	manage(map[string]any{"Action": "accounts", "Accounts": true})
	account(map[string]string{"Action": "link", "Event": ledger, "ID": id})
	account(map[string]any{"Action": "count", "Year": year, "ID": id, "Opening": 4000, "Actual": 4000})
	lines := f.atomic(a.yearBalances, "/api/year-balances?year="+year, nil).([]accountBalance)
	found := false
	for _, line := range lines {
		if line.ID == id && line.Opening != nil && *line.Opening == 4000 && line.Actual != nil && *line.Actual == 4000 {
			found = true
		}
	}
	if !found {
		t.Fatal("Treasury count missing after retry")
	}
	accounts := account(nil).(map[string]any)
	if got := len(accounts["accounts"].([]fireAccount)); got != initialCount+1 {
		t.Fatalf("Treasury account retry changed the count from %d to %d, expected one new account", initialCount, got)
	}
	manage(map[string]any{"Action": "accounts", "Accounts": false})
	summary := func(action string) any {
		return f.atomic(a.donationReports, "/api/donation-reports", map[string]string{"Action": action, "Period": "2077"})
	}
	preview := summary("Vorschau").(map[string]any)
	digest := preview["sha256"].(string)
	report := uuid()
	for _, step := range []string{"Geprüft", "Exportiert", "Übermittelt", "Bestätigt", "Korrektur"} {
		f.atomic(a.donationReports, "/api/donation-reports", donationCommand{Action: step, Period: "2077", Report: report, Request: uuid(), Digest: digest, Reason: "Synthetic review evidence"})
	}
	file := f.atomic(a.donationReports, "/api/donation-reports", donationCommand{Action: "Datei", Period: "2077", Report: report}).(map[string]any)
	if file["sha256"] != digest || digestHex([]byte(file["datei"].(string))) != digest {
		t.Fatal("Donation export does not match reviewed preview")
	}
	history := summary("Verlauf").([]map[string]any)
	if len(history) != 5 {
		t.Fatalf("expected five distinct reporting decisions, got %d", len(history))
	}
}
func (f *transactionFixture) checkAccessChanges(ledger string) {
	a, t := f.app, f.t
	user := "assistant-cashier@example.invalid"
	q := changeAccount{Action: "create", Login: user, Label: "Assistant cashier", Role: roleWrite, Password: secret(), CurrentPassword: os.Getenv("BONFIRE_ADMIN_PASSWORD"), Events: []string{ledger}, Reason: "Temporary cashbook access"}
	edit := func() { f.atomic(a.editAdminUser, "/api/admin/users/edit", q) }
	edit()
	q.ID = user
	q.Version = 1
	q.Action = "edit"
	q.Role = roleRead
	q.Events = nil
	edit()
	access := func(action string) {
		f.atomic(a.access, "/api/access", map[string]string{"Action": action, "Name": user, "Event": ledger, "Reason": "Revised duties", "CurrentPassword": q.CurrentPassword})
	}
	access("grant")
	access("revoke")
	q.Version = 4
	for _, action := range []string{"password", "mfa", "disable", "enable", "sessions"} {
		// A registered passkey must not survive an administrative recovery.
		credential := f.value(`INSERT INTO passkeys(id,username,rp_id,name,credential_id,credential)
			VALUES(gen_random_uuid(),$1,'localhost','Synthetic key',convert_to(gen_random_uuid()::text,'UTF8'),'{}'::jsonb) RETURNING id::text`, user)
		q.Action = action
		edit()
		q.Version++
		kept := f.value("SELECT count(*)::text FROM passkeys WHERE id=$1::uuid", credential)
		if want := map[bool]string{true: "1", false: "0"}[action == "enable" || action == "sessions"]; kept != want {
			t.Fatalf("passkey count after %s: got %s, want %s", action, kept, want)
		}
		f.value("WITH d AS (DELETE FROM passkeys WHERE username=$1 RETURNING 1) SELECT count(*)::text FROM d", user)
	}
	if f.value("SELECT role FROM users WHERE name=$1", user) != roleRead || f.value("SELECT count(*)::text FROM grants_event WHERE username=$1", user) != "0" {
		t.Fatal("revoked permissions survived retry")
	}
}
func (f *transactionFixture) checkIncidentDisclosure(target string) {
	t := f.t
	t.Helper()
	readSnapshot := func(cookie string) deviceInfo {
		t.Helper()
		r := httptest.NewRequestWithContext(t.Context(), http.MethodPost, "/api/online?event="+f.event, strings.NewReader("{}"))
		r.AddCookie(&http.Cookie{Name: "bonfire_session", Value: cookie})
		out, err := f.app.syncEvent(t.Context(), httptest.NewRecorder(), r)
		if err != nil {
			t.Fatal(err)
		}
		raw, err := json.Marshal(out)
		if err != nil || bytes.Contains(raw, []byte("Archived statement:")) {
			t.Fatal("A device snapshot exposed a private incident explanation")
		}
		for _, item := range out.(map[string]any)["devices"].([]deviceInfo) {
			if item.ID == target {
				return item
			}
		}
		t.Fatal("The incident device is missing from the snapshot")
		return deviceInfo{}
	}
	reader := readSnapshot(auditReaderSession(t, f))
	admin := readSnapshot(f.cookie)
	if reader.IncidentState != "returning" || reader.InitialDecision != "" || reader.LatestDecision != "" {
		t.Fatal("Reader must receive only the incident state")
	}
	for _, item := range []struct{ id, reason string }{
		{admin.InitialDecision, "Archived statement: incident"},
		{admin.LatestDecision, "Archived statement: return"},
	} {
		if item.id == "" {
			t.Fatal("Missing administrator decision reference")
		}
		const query = "SELECT count(*)::text FROM audit WHERE event=$1 AND subject=$2 AND action='Decision explanation viewed'"
		if f.value(query, f.event, item.id) != "0" {
			t.Fatal("Sync recorded a disclosure before the explicit request")
		}
		result, err := f.request(t.Context(), f.app.adminDecision, "/api/admin/audit/decision?id="+item.id, nil)
		if err != nil {
			t.Fatal(err)
		}
		if result.(map[string]string)["explanation"] != item.reason || f.value(query, f.event, item.id) != "1" {
			t.Fatal("The explicit read must return the matching explanation and record one disclosure")
		}
	}
	// An older installation could store arbitrary text in the semantic action.
	// A later unlinked legacy event must not point back to an earlier explanation.
	if _, err := f.owner.Exec(t.Context(), "INSERT INTO audit(event,username,action,subject) VALUES($1,'leitung',$2,$3)",
		f.event, "Gerät zurück – ausstehende Vorgänge einzeln prüfen · Archived statement: synthetic legacy suffix", target); err != nil {
		t.Fatal(err)
	}
	legacy := readSnapshot(f.cookie)
	if legacy.IncidentState != "returning" || legacy.LatestDecision != "" || legacy.InitialDecision != admin.InitialDecision {
		t.Fatal("Legacy incident exposed stale evidence or lost its state")
	}
}

func (f *transactionFixture) checkHistoricalRecords(year, date string) {
	t, a := f.t, f.app
	e := f.atomic(a.events, "/api/events", event{Name: "Migrated records", Starts: date, Ends: date, Year: year}).(event)
	f.event = e.ID
	historical := uuid()
	recorded := uuid()
	// Existing device records must remain reviewable while offline collection is disabled.
	_, err := f.owner.Exec(t.Context(), "INSERT INTO devices(id,username,event,name,secret,expires) VALUES($1,'leitung',$2,'Retired device',$3,now())", historical, e.ID, hash(secret()))
	if err != nil {
		t.Fatal(err)
	}
	historicalFile := data{Date: date, Label: "Historical conflict", Number: 438, PDF: "stored-pdf", DOCX: "stored-word", Note: `{"Profile":"invoice_cash_a4"}`}
	_, err = f.owner.Exec(t.Context(), "INSERT INTO operations(id,event,device,seq,digest,target,base,kind,data,outcome) VALUES($1,$2,$3,1,$4,$5,0,'original',$6,'Konflikt')", recorded, e.ID, historical, hash(recorded), uuid(), historicalFile)
	if err != nil {
		t.Fatal(err)
	}
	manage := func(action, target string) any {
		return f.atomic(a.manage, "/api/manage", map[string]string{"Action": action, "Target": target, "Reason": "Archived statement reconciliation"})
	}
	for _, action := range []string{"incident", "incomplete", "return"} {
		f.atomic(a.manage, "/api/manage", map[string]string{"Action": action, "Target": historical, "Reason": "Archived statement: " + action})
	}
	if got := f.value("SELECT incident_state FROM devices WHERE id=$1", historical); got != "returning" {
		t.Fatal(got)
	}
	f.checkIncidentDisclosure(historical)
	if got := f.value("SELECT count(*)::text FROM decision_evidence p JOIN audit a ON a.id=p.audit_id WHERE a.event=$1 AND a.subject=$2 AND p.explanation='Archived statement: incomplete'", e.ID, historical); got != "1" {
		t.Fatal("The interim incomplete assessment lost its explanation")
	}
	file := manage("conflict-file", recorded).(map[string]any)
	if file["pdf"] != historicalFile.PDF || file["docx"] != historicalFile.DOCX {
		t.Fatal("archived receipt bytes changed")
	}
	f.atomic(a.syncEvent, "/api/online?event="+e.ID, request{Resolve: recorded, Choice: "beibehalten", Reason: "Retain the existing original"})
	if got := f.value("SELECT outcome FROM operations WHERE id=$1", recorded); got != "Geklärt" {
		t.Fatalf("unexpected resolution outcome: %s", got)
	}
	if got := f.value("SELECT p.explanation FROM decision_evidence p JOIN audit a ON a.id=p.audit_id WHERE a.event=$1 AND a.subject=$2 AND a.action LIKE 'beibehalten:%'", e.ID, recorded); got != "Retain the existing original" {
		t.Fatal("The kept conflict lost its explanation")
	}
	list := manage("conflict-originals", "").([]map[string]any)
	if len(list) != 1 || list[0]["outcome"] != "Geklärt" {
		t.Fatal("resolved originals disappeared from history")
	}
	// Historical submissions still require an explicit, current cashier decision.
	target, pending := uuid(), uuid()
	submission := data{Label: "Historical payment", Amount: amount(1900), Date: date}
	_, err = f.owner.Exec(t.Context(), "INSERT INTO operations(id,event,device,seq,digest,target,base,kind,data,outcome) VALUES($1,$2,$3,2,$4,$5,0,'income',$6,'Konflikt')", pending, e.ID, historical, hash(pending), target, submission)
	if err != nil {
		t.Fatal(err)
	}
	resolution := request{Resolve: pending, Choice: "übernehmen", Reason: "Cashier checked receipt and cash count", Last: 1}
	if _, err = f.request(t.Context(), a.syncEvent, "/api/online?event="+e.ID, resolution); err == nil {
		t.Fatal("Accepted a conflict decision against a stale revision")
	}
	resolution.Last = 0
	f.atomic(a.syncEvent, "/api/online?event="+e.ID, resolution)
	if got := f.value("SELECT data->>'Amount' FROM entries WHERE event=$1 AND id=$2", e.ID, target); got != "1900" {
		t.Fatal("Resolution lost the original financial statement")
	}
	// An accepted conflict keeps its explanation in the protected record only
	// (checkExplanationsConfined): a correction without its own note gets a
	// neutral note, and a new contact whose name is taken a neutral distinction.
	correction := uuid()
	_, err = f.owner.Exec(t.Context(), "INSERT INTO operations(id,event,device,seq,digest,target,base,kind,data,outcome) VALUES($1,$2,$3,3,$4,$5,0,'income',$6,'Konflikt')",
		correction, e.ID, historical, hash(correction), target, data{Label: "Historical correction", Amount: amount(2100), Date: date})
	if err != nil {
		t.Fatal(err)
	}
	f.atomic(a.syncEvent, "/api/online?event="+e.ID, request{Resolve: correction, Choice: "übernehmen", Reason: "Synthetic private reason for an empty note", Last: 1})
	if got := f.value("SELECT data->>'Note' FROM entries WHERE event=$1 AND id=$2", e.ID, target); got != "Konflikt übernommen" {
		t.Fatalf("an accepted correction got the note %q", got)
	}
	taken := "Synthetic taken name " + uuid()[:8]
	f.atomic(a.syncEvent, "/api/online?event="+e.ID, request{Ops: []op{{ID: uuid(), Target: uuid(), Kind: "contact", Data: data{Label: taken, Date: date}}}})
	duplicate, contact := uuid(), uuid()
	_, err = f.owner.Exec(t.Context(), "INSERT INTO operations(id,event,device,seq,digest,target,base,kind,data,outcome) VALUES($1,$2,$3,4,$4,$5,0,'contact',$6,'Konflikt')",
		duplicate, e.ID, historical, hash(duplicate), contact, data{Label: taken, Date: date})
	if err != nil {
		t.Fatal(err)
	}
	f.atomic(a.syncEvent, "/api/online?event="+e.ID, request{Resolve: duplicate, Choice: "übernehmen", Reason: "Synthetic private reason for a taken contact name"})
	if got := f.value("SELECT data->'Fields'->>'distinct' FROM directory WHERE id=$1", contact); got != "Konflikt "+duplicate[:8] {
		t.Fatalf("an accepted contact got the distinction %q", got)
	}
}

// Previously applied migrations are immutable. Refuse a database whose recorded
// checksum differs, even when all later schema objects already exist.
// checkAppStart covers what the app does at its start under its restricted
// role: it serves only a database at its own schema, and it seals a seed
// that is still stored in the clear.
func (f *transactionFixture) checkAppStart() {
	ctx := f.t.Context()
	if err := requireCurrentSchema(ctx, f.app.db); err != nil {
		f.t.Fatalf("The app refused the schema it was built for: %v", err)
	}
	latest := f.value("SELECT max(version)::text FROM migrations")
	digest := f.value("DELETE FROM migrations WHERE version=$1::int RETURNING digest", latest)
	if requireCurrentSchema(ctx, f.app.db) == nil {
		f.t.Fatal("The app accepted a database one migration behind")
	}
	f.value("INSERT INTO migrations VALUES($1::int,$2) RETURNING version::text", latest, digest)
	if err := requireCurrentSchema(ctx, f.app.db); err != nil {
		f.t.Fatalf("The app refused the restored schema: %v", err)
	}
	// A refused read is reported as such, not as a schema to migrate.
	if _, err := f.owner.Exec(ctx, "REVOKE SELECT ON migrations FROM bonfire_runtime"); err != nil {
		f.t.Fatal(err)
	}
	refused := requireCurrentSchema(ctx, f.app.db)
	if _, err := f.owner.Exec(ctx, "GRANT SELECT ON migrations TO bonfire_runtime"); err != nil {
		f.t.Fatal(err)
	}
	if refused == nil || refused.Error() != "The database refused reading the schema version (SQLSTATE 42501)." {
		f.t.Fatalf("A refused schema read was reported as %v", refused)
	}

	const seed = "JBSWY3DPEHPK3PXP"
	account := uuid()
	f.value("INSERT INTO users(name,password,role,otp_secret) VALUES($1,'unused','Read',$2) RETURNING name", account, seed)
	if err := f.app.totp.verifyDatabase(ctx, f.app.db, true); err != nil {
		f.t.Fatalf("The app could not seal a stored seed under its own role: %v", err)
	}
	stored := f.value("SELECT otp_secret FROM users WHERE name=$1", account)
	if opened, err := f.app.totp.open(account, "active", stored); err != nil || opened != seed {
		f.t.Fatalf("The sealed seed does not open: %v", err)
	}
}

func (f *transactionFixture) checkMigrationIntegrity() {
	ctx := f.t.Context()
	rows, err := f.owner.Query(ctx, "SELECT version FROM migrations ORDER BY version")
	if err != nil {
		f.t.Fatal(err)
	}
	versions, err := pgx.CollectRows(rows, pgx.RowTo[int])
	if err != nil {
		f.t.Fatal(err)
	}
	for _, v := range versions {
		original := f.value("SELECT digest FROM migrations WHERE version=$1", v)
		if _, err = f.owner.Exec(ctx, "UPDATE migrations SET digest='stale' WHERE version=$1", v); err != nil {
			f.t.Fatal(err)
		}
		if initialize(ctx, f.owner) == nil {
			f.t.Fatalf("Startup accepted a changed migration %d", v)
		}
		if _, err = f.owner.Exec(ctx, "UPDATE migrations SET digest=$2 WHERE version=$1", v, original); err != nil {
			f.t.Fatal(err)
		}
	}
	if err := initialize(ctx, f.owner); err != nil {
		f.t.Fatalf("Verified migrations failed to restart: %v", err)
	}
}
