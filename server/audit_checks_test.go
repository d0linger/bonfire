package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
)

// intact fails where the audit log does not match its seals any more.
func (f *transactionFixture) intact(after string) {
	f.t.Helper()
	out, err := f.request(f.t.Context(), f.app.startAuditCheck, "/api/admin/audit/integrity", map[string]string{})
	if err != nil {
		f.t.Fatal(err)
	}
	for _, chain := range out.(map[string]any)["Chains"].([]auditChainCheck) {
		if !chain.OK {
			f.t.Fatalf("broken audit chain on %s from line %d %s", chain.Lane, chain.First, after)
		}
	}
}

func TestAuditCheckTurnIsSundayAtFourInVienna(t *testing.T) {
	for _, tc := range []struct{ name, now, want string }{
		{"in the week", "2026-12-30T11:00:00Z", "2026-12-27T03:00:00Z"},
		{"over the new year", "2027-01-01T11:00:00Z", "2026-12-27T03:00:00Z"},
		{"a second before", "2026-12-27T02:59:59Z", "2026-12-20T03:00:00Z"},
		{"on time", "2026-12-27T03:00:00Z", "2026-12-27T03:00:00Z"},
		{"already Sunday in Vienna", "2026-12-26T23:30:00Z", "2026-12-20T03:00:00Z"},
		{"the clocks went forward", "2027-03-28T02:00:00Z", "2027-03-28T02:00:00Z"},
		{"just before that", "2027-03-28T01:59:59Z", "2027-03-21T03:00:00Z"},
		{"the clocks went back", "2026-10-25T03:00:00Z", "2026-10-25T03:00:00Z"},
		{"just before that one", "2026-10-25T02:59:59Z", "2026-10-18T02:00:00Z"},
	} {
		now, err := time.Parse(time.RFC3339, tc.now)
		if err != nil {
			t.Fatal(err)
		}
		if got := auditCheckTurn(now).UTC().Format(time.RFC3339); got != tc.want {
			t.Errorf("%s: %s, want %s", tc.name, got, tc.want)
		}
	}
}

// Each change happens in a transaction that is taken back, so the log of the
// other tests stays as it is.
func TestAuditCheckFindsWhatWasChanged(t *testing.T) {
	f := newTxFixture(t)
	ctx := t.Context()
	year, err := f.request(ctx, f.app.years, "/api/years", fiscalYear{Name: "Synthetic log check", Starts: "2853-01-01", Ends: "2853-12-31"})
	if err != nil {
		t.Fatal(err)
	}
	ledger := f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", year.(fiscalYear).ID)
	f.event = ledger
	if _, err = f.request(ctx, f.app.manage, "/api/manage", map[string]any{"Action": "accounts", "Accounts": false}); err != nil {
		t.Fatal(err)
	}
	for range 4 {
		f.mustBook(ledger, op{ID: uuid(), Target: uuid(), Kind: "expense", Data: data{Label: "Synthetic hose", Date: "2853-05-02", Amount: amount(8750), Method: "Bar"}})
	}
	tx, err := f.owner.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(context.Background())
	run := func(sql string, args ...any) {
		t.Helper()
		if _, err := tx.Exec(ctx, sql, args...); err != nil {
			t.Fatalf("%s: %v", sql, err)
		}
	}
	// The lines of a chain, the last ones first.
	lines := func(lane string) []int64 {
		t.Helper()
		rows, err := tx.Query(ctx, "SELECT audit_id FROM audit_seals WHERE lane=$1 ORDER BY position DESC LIMIT 6", lane)
		if err != nil {
			t.Fatal(err)
		}
		ids, err := pgx.CollectRows(rows, pgx.RowTo[int64])
		if err != nil || len(ids) < 6 {
			t.Fatalf("%s has too few lines: %v %v", lane, ids, err)
		}
		return ids
	}
	// A line is sealed when it is committed; here at once.
	run("SET CONSTRAINTS ALL IMMEDIATE")
	// An older check, whose end is still there once the last lines are gone.
	if outcome, _, err := checkAuditLog(ctx, tx, "", time.Now()); err != nil || outcome != "intact" {
		t.Fatal(outcome, err)
	}
	run("INSERT INTO audit(username,action,subject) SELECT 'leitung','Synthetic','Line '||n FROM generate_series(1,6) n")
	run("INSERT INTO audit(username,action,subject,event) SELECT 'leitung','Synthetic','Line '||n,$1 FROM generate_series(1,3) n", ledger)
	finance, operations := lines("Finanzen"), lines("Betrieb")
	shorten := func() {
		run("SET LOCAL session_replication_role='replica'")
		run("DELETE FROM audit_seals WHERE audit_id=ANY($1)", finance[:2])
		run("DELETE FROM audit WHERE id=ANY($1)", finance[:2])
		run(`UPDATE audit_chain_heads h SET position=s.position,digest=s.digest FROM audit_seals s WHERE s.audit_id=$1 AND h.lane=s.lane`, finance[2])
		run("SET LOCAL session_replication_role='origin'")
	}
	check := func(name, lane string, first func() int64, change func()) {
		t.Helper()
		run("SAVEPOINT change")
		if _, _, err := checkAuditLog(ctx, tx, "", time.Now()); err != nil {
			t.Fatal(err)
		}
		change()
		want := "intact"
		if lane != "" {
			want = "broken"
		}
		// What was found does not become the measure of the next check.
		for range 2 {
			outcome, chains, err := checkAuditLog(ctx, tx, "", time.Now())
			if err != nil {
				t.Fatal(err)
			}
			if len(chains) != 2 || outcome != want {
				t.Fatalf("%s: %s %+v", name, outcome, chains)
			}
			for _, c := range chains {
				line := int64(0)
				if c.Lane == lane {
					line = first()
				}
				if c.OK != (c.Lane != lane) || c.First != line {
					t.Fatalf("%s: %+v, expected %s from line %d", name, chains, lane, line)
				}
			}
		}
		run("ROLLBACK TO SAVEPOINT change")
	}
	none := func() int64 { return 0 }
	at := func(id int64) func() int64 { return func() int64 { return id } }
	quietly := func(sql string, args ...any) func() {
		return func() {
			run("SET LOCAL session_replication_role='replica'")
			run(sql, args...)
			run("SET LOCAL session_replication_role='origin'")
		}
	}
	check("nothing", "", none, func() {})
	check("a new line", "", none, func() { run("INSERT INTO audit(username,action,subject) VALUES('leitung','Synthetic','Line')") })
	check("a line altered", "Operations", at(operations[3]), quietly("UPDATE audit SET subject=subject||'.' WHERE id=$1", operations[3]))
	check("a line moved to the other log", "Finance", at(finance[1]), quietly("UPDATE audit SET event=NULL WHERE id=$1", finance[1]))
	check("a booking behind a line altered", "Finance", func() int64 {
		var id int64
		// The seal of a posting covers what it wrote into the books; the lines about
		// single fields carry their values themselves.
		if err := tx.QueryRow(ctx, `SELECT a.id FROM audit a JOIN audit_seals s ON s.audit_id=a.id
			JOIN journal_history j ON j.event=a.event AND j.operation=audit_operation_id(a.subject) AND j.id<=s.history_limit
			WHERE a.entity_type IS NULL AND j.id=(SELECT min(id) FROM journal_history WHERE event=$1) ORDER BY a.id LIMIT 1`, ledger).Scan(&id); err != nil {
			t.Fatal(err)
		}
		return id
	}, quietly(`UPDATE journal_history SET data=jsonb_set(data,'{Amount}','1') WHERE id=(SELECT min(id) FROM journal_history WHERE event=$1)`, ledger))
	check("a line without its seal", "Operations", at(operations[2]), quietly("DELETE FROM audit_seals WHERE audit_id=$1", operations[2]))
	var apart int64
	check("a line sealed in a chain of its own", "Finance", func() int64 { return apart }, func() {
		run("SET LOCAL session_replication_role='replica'")
		run("INSERT INTO audit_chain_heads(lane) VALUES('Daneben')")
		if err := tx.QueryRow(ctx, "INSERT INTO audit(username,action,subject,event) VALUES('leitung','Synthetic','Line',$1) RETURNING id", ledger).Scan(&apart); err != nil {
			t.Fatal(err)
		}
		run("INSERT INTO audit_seals SELECT a.id,'Daneben',1,audit_row_hash('','Daneben',1,a,0,false),0,false FROM audit a WHERE a.id=$1", apart)
		run("UPDATE audit_chain_heads SET position=1,digest=(SELECT digest FROM audit_seals WHERE audit_id=$1) WHERE lane='Daneben'", apart)
		run("SET LOCAL session_replication_role='origin'")
	})
	check("a line removed, its seal left", "Operations", at(operations[2]), quietly("DELETE FROM audit WHERE id=$1", operations[2]))
	check("a line removed with its seal", "Finance", at(finance[2]), func() {
		quietly("DELETE FROM audit_seals WHERE audit_id=$1", finance[3])()
		quietly("DELETE FROM audit WHERE id=$1", finance[3])()
	})
	check("the end cut off", "Finance", none, func() {
		quietly("DELETE FROM audit_seals WHERE audit_id=$1", finance[0])()
		quietly("DELETE FROM audit WHERE id=$1", finance[0])()
	})
	// Someone who also sets the recorded end back leaves a chain that is right in
	// itself; the check before it knows better, also once new lines were added.
	check("the end cut off and hidden", "Finance", none, shorten)
	check("and filled up again", "Finance", none, func() {
		shorten()
		run("INSERT INTO audit(username,action,subject,event) SELECT 'leitung','Synthetic','Line',$1 FROM generate_series(1,5)", ledger)
	})
	check("the recorded end counts one more", "Finance", none, quietly("UPDATE audit_chain_heads SET position=position+1 WHERE lane='Finanzen'"))
	check("the recorded end has another digest", "Finance", none, quietly("UPDATE audit_chain_heads SET digest='x' WHERE lane='Finanzen'"))
	check("no record of the end", "Operations", none, quietly("DELETE FROM audit_chain_heads WHERE lane='Betrieb'"))
	// A new installation is checked before anything was booked.
	quietly("DELETE FROM audit_checks")()
	quietly("DELETE FROM audit_seals WHERE lane='Finanzen'")()
	quietly("DELETE FROM audit WHERE event IS NOT NULL")()
	quietly("UPDATE audit_chain_heads SET position=0,digest='' WHERE lane='Finanzen'")()
	check("the first booking", "", none, func() {
		run("INSERT INTO audit(username,action,subject,event) VALUES('leitung','Synthetic','Line',$1)", ledger)
	})
}

func TestWeeklyAuditCheckRunsOncePerTurn(t *testing.T) {
	f := newTxFixture(t)
	ctx := t.Context()
	if _, err := f.owner.Exec(ctx, "DELETE FROM audit_checks"); err != nil {
		t.Fatal(err)
	}
	kept := func(label, want string) {
		t.Helper()
		if got := f.value("SELECT coalesce(string_agg(outcome,' ' ORDER BY id),'') FROM audit_checks WHERE username IS NULL"); got != want {
			t.Fatalf("%s: %q, want %q", label, got, want)
		}
	}
	run := func(label string, now time.Time, want string) {
		t.Helper()
		if err := f.app.weeklyAuditCheck(ctx, now); err != nil {
			t.Fatalf("%s: %v", label, err)
		}
		kept(label, want)
	}
	lines := f.value("SELECT count(*)::text FROM audit")
	sunday := auditCheckTurn(time.Now())
	run("the release is new", sunday.Add(30*time.Hour), "intact")
	run("a minute later", sunday.Add(30*time.Hour+time.Minute), "intact")
	next := sunday.AddDate(0, 0, 7)
	run("before the next turn", next.Add(-time.Minute), "intact")
	run("the next turn", next, "intact intact")
	if f.value("SELECT count(*)::text FROM audit") != lines {
		t.Fatal("a check lengthened the log")
	}
	// A check by hand takes no turn away, and another instance is not doubled.
	later := next.AddDate(0, 0, 7)
	if _, err := f.owner.Exec(ctx, "INSERT INTO audit_checks(at,username,outcome) VALUES($1,'leitung','intact')", later); err != nil {
		t.Fatal(err)
	}
	other, err := f.owner.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer other.Rollback(context.Background())
	if _, err = other.Exec(ctx, "SELECT pg_advisory_xact_lock(hashtextextended('audit-check',0))"); err != nil {
		t.Fatal(err)
	}
	run("another instance checks", later, "intact intact")
	if err = other.Rollback(ctx); err != nil {
		t.Fatal(err)
	}
	run("by the other instance alone", later, "intact intact intact")
	// A clock that ran ahead once must not silence the check for good.
	if _, err = f.owner.Exec(ctx, "DELETE FROM audit_checks; INSERT INTO audit_checks(at,outcome) VALUES('2999-01-01','intact')"); err != nil {
		t.Fatal(err)
	}
	run("a result from the future", next, "intact intact")

	// What stops a check is noted once it began, and the next attempt waits.
	reached := 0
	for at := 1; ; at++ {
		if _, err = f.owner.Exec(ctx, "DELETE FROM audit_checks"); err != nil {
			t.Fatal(err)
		}
		plan := &interruptedQuery{at: at}
		err := f.app.weeklyAuditCheck(context.WithValue(ctx, interruptionKey{}, plan), next)
		if !plan.interrupted {
			if err != nil {
				t.Fatal(err)
			}
			kept("nothing in the way", "intact")
			break
		}
		if err == nil {
			t.Fatalf("a check stopped at statement %d passed", at)
		}
		if got := f.value("SELECT count(*)::text FROM audit_checks"); got == "0" {
			if reached > 0 {
				t.Fatalf("a check stopped at statement %d left no note", at)
			}
			continue
		}
		reached++
		kept("stopped", "unfinished")
		run("too early", next.Add(auditCheckRetry-time.Second), "unfinished")
		run("tried again", next.Add(auditCheckRetry), "unfinished intact")
	}
	if reached < 3 {
		t.Fatalf("only %d statements were stopped", reached)
	}
	// The app stops: nothing is noted, the next start makes it up.
	if _, err = f.owner.Exec(ctx, "DELETE FROM audit_checks"); err != nil {
		t.Fatal(err)
	}
	stopped, stop := context.WithCancel(ctx)
	stop()
	if err = f.app.weeklyAuditCheck(stopped, next); err == nil {
		t.Fatal("a stopped app finished a check")
	}
	kept("the app stopped", "")
}

// That a check came to no end is noted once its lock is gone. Another check may be done
// by then; the page would say that one is still to come if the note stood above it.
func TestUnfinishedAuditCheckKeepsItsPlace(t *testing.T) {
	f := newTxFixture(t)
	ctx := t.Context()
	// A connection that was cut off keeps its lock for a moment.
	another := func() {
		for range 500 {
			_, err := f.request(ctx, f.app.startAuditCheck, "/api/admin/audit/integrity", map[string]string{})
			if err == nil {
				return
			}
			var refused problem
			if !errors.As(err, &refused) || refused.code != 409 {
				t.Fatal(err)
			}
			time.Sleep(10 * time.Millisecond)
		}
		t.Fatal("the lock is never free")
	}
	noted := 0
	for at := 1; ; at++ {
		if _, err := f.owner.Exec(ctx, "DELETE FROM audit_checks"); err != nil {
			t.Fatal(err)
		}
		plan := &interruptedQuery{at: at, meanwhile: another}
		err := f.app.weeklyAuditCheck(context.WithValue(ctx, interruptionKey{}, plan), time.Now())
		if !plan.interrupted {
			if err != nil {
				t.Fatal(err)
			}
			break
		}
		if err == nil {
			t.Fatalf("a check stopped at statement %d passed", at)
		}
		switch got := f.value("SELECT coalesce(string_agg(outcome,' ' ORDER BY id),'') FROM audit_checks"); {
		case got == "unfinished intact":
			noted++
		case got != "" || noted > 0:
			t.Fatalf("stopped at statement %d, the list says %q", at, got)
		}
	}
	if noted < 3 {
		t.Fatalf("only %d checks were noted", noted)
	}
}

// Of two checks at once, the one that read the log earlier could be kept as the
// latest and hide what the other found. So the second is refused at once; it does
// not hold a connection to the database until the first is done.
func TestAuditChecksDoNotOverlap(t *testing.T) {
	f := newTxFixture(t)
	ctx := t.Context()
	first, err := f.owner.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer first.Rollback(context.Background())
	if free, err := auditCheckFree(ctx, first); err != nil || !free {
		t.Fatal(free, err)
	}
	before := f.value("SELECT count(*)::text FROM audit_checks")
	_, err = f.request(ctx, f.app.startAuditCheck, "/api/admin/audit/integrity", map[string]string{})
	var refused problem
	if !errors.As(err, &refused) || refused.code != 409 {
		t.Fatalf("a second check at the same time came to %v", err)
	}
	if after := f.value("SELECT count(*)::text FROM audit_checks"); after != before {
		t.Fatalf("%s results are kept instead of %s", after, before)
	}
	if err = first.Rollback(ctx); err != nil {
		t.Fatal(err)
	}
	f.intact("after the first check ended")
}

// metric is what /metrics says of a figure.
func (f *transactionFixture) metric(name string) string {
	f.t.Helper()
	w := httptest.NewRecorder()
	f.app.metrics(w, httptest.NewRequestWithContext(f.t.Context(), "GET", "/metrics", nil))
	_, rest, _ := strings.Cut(w.Body.String(), "\n"+name+" ")
	value, _, _ := strings.Cut(rest, "\n")
	return value
}

func TestAuditChecksAreKeptAndListed(t *testing.T) {
	f := newTxFixture(t)
	ctx := t.Context()
	if _, err := f.owner.Exec(ctx, "DELETE FROM audit_checks"); err != nil {
		t.Fatal(err)
	}
	list := func() []keptAuditCheck {
		t.Helper()
		out, err := f.request(ctx, f.app.auditChecks, "/api/admin/audit/integrity", nil)
		if err != nil {
			t.Fatal(err)
		}
		return out.(map[string]any)["checks"].([]keptAuditCheck)
	}
	if raw, err := json.Marshal(list()); err != nil || string(raw) != "[]" {
		t.Fatalf("no checks read as %s (%v)", raw, err)
	}
	if err := f.app.weeklyAuditCheck(ctx, time.Now()); err != nil {
		t.Fatal(err)
	}
	found := f.atomic(f.app.startAuditCheck, "/api/admin/audit/integrity", map[string]string{}).(map[string]any)
	// Reading them checks nothing: the seals are out of reach meanwhile.
	tx, err := f.owner.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(context.Background())
	if _, err = tx.Exec(ctx, "LOCK audit_seals IN ACCESS EXCLUSIVE MODE"); err != nil {
		t.Fatal(err)
	}
	checks := list()
	if len(checks) != 2 || checks[1].By != "" || checks[1].Outcome != "intact" {
		t.Fatalf("%+v", checks)
	}
	name := f.value("SELECT " + accountLabel + " FROM users u WHERE name='leitung'")
	if last := checks[0]; last.By != name || last.Outcome != found["Outcome"] || !last.At.Equal(found["At"].(time.Time).Truncate(time.Microsecond)) {
		t.Fatalf("%+v, expected %+v by %s", last, found, name)
	}
	var chains []auditChainCheck
	if err = json.Unmarshal(checks[0].Chains, &chains); err != nil || !slices.Equal(chains, found["Chains"].([]auditChainCheck)) {
		t.Fatalf("%s, expected %+v (%v)", checks[0].Chains, found["Chains"], err)
	}
	for _, c := range chains {
		if !c.OK || c.Entries == 0 || c.First != 0 || c.Digest != "" {
			t.Fatalf("%+v", c)
		}
	}
	if f.value(`SELECT (NOT has_any_column_privilege('bonfire_runtime','audit_checks','UPDATE')
		AND NOT has_table_privilege('bonfire_runtime','audit_checks','DELETE,TRUNCATE'))::text`) != "true" {
		t.Fatal("the app can change what a check found")
	}
	if f.metric("bonfire_audit_log_broken") != "0" || f.metric("bonfire_audit_log_checked_timestamp_seconds") != f.value("SELECT extract(epoch FROM max(at))::bigint::text FROM audit_checks") {
		t.Fatal("the metrics do not tell the last check")
	}
	// The time belongs to the same check, also where the clock ran ahead before.
	if _, err = f.owner.Exec(ctx, "INSERT INTO audit_checks(at,outcome) VALUES('2999-01-01','intact'),(now(),'broken'),(now()+interval '1 day','unfinished')"); err != nil {
		t.Fatal(err)
	}
	if f.metric("bonfire_audit_log_broken") != "1" || f.metric("bonfire_audit_log_checked_timestamp_seconds") != f.value("SELECT extract(epoch FROM at)::bigint::text FROM audit_checks WHERE outcome='broken'") {
		t.Fatal("the metrics do not tell a broken log")
	}
	// What it found stays on the list, however many checks could not be completed since.
	if _, err = f.owner.Exec(ctx, "INSERT INTO audit_checks(at,outcome) SELECT now()+n*interval '6 hours','unfinished' FROM generate_series(5,64) n"); err != nil {
		t.Fatal(err)
	}
	checks = list()
	if last := checks[len(checks)-1]; len(checks) != 54 || last.Outcome != "broken" || checks[0].Outcome != "unfinished" || !checks[0].At.After(checks[1].At) {
		t.Fatalf("%d checks, the oldest %+v, the newest %+v", len(checks), last, checks[0])
	}
	if _, err = f.owner.Exec(ctx, "DELETE FROM audit_checks"); err != nil {
		t.Fatal(err)
	}
}
