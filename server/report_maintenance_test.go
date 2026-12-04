package main

import (
	"context"
	"testing"
	"time"
)

func TestExpiredSessionMaintenance(t *testing.T) {
	f := newTxFixture(t)
	expired := hash(secret())
	f.value("INSERT INTO sessions(token,username,expires) VALUES($1,'leitung','0001-01-01') RETURNING 'seeded'", expired)
	for range 2 {
		if err := f.app.pruneExpiredSessions(t.Context()); err != nil {
			t.Fatal(err)
		}
	}
	if f.value("SELECT count(*)::text FROM sessions WHERE token=$1", expired) != "0" {
		t.Fatal("expired session was retained")
	}
	if _, err := f.request(t.Context(), f.app.workplace, "/api/workplace", nil); err != nil {
		t.Fatalf("cleanup invalidated a live session: %v", err)
	}
}

func TestStatusUsesLastExplicitIntegrityCheck(t *testing.T) {
	f := newTxFixture(t)
	status := func(ctx context.Context) map[string]any {
		out, err := f.request(ctx, f.app.adminStatus, "/api/admin/status", nil)
		if err != nil {
			t.Fatal(err)
		}
		return out.(map[string]any)
	}
	if at := status(t.Context())["chainsVerifiedAt"].(*time.Time); at != nil {
		t.Fatal("fresh app reported an integrity observation")
	}
	out, err := f.request(t.Context(), f.app.adminIntegrity, "/api/admin/audit/integrity", nil)
	if err != nil {
		t.Fatal(err)
	}
	proof := out.(map[string]any)
	if len(proof["chains"].([]auditChainCheck)) == 0 {
		t.Fatal("explicit verification returned no chains")
	}
	tx, err := f.owner.Begin(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(context.Background())
	if _, err = tx.Exec(t.Context(), "LOCK audit_seals IN ACCESS EXCLUSIVE MODE"); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
	defer cancel()
	if got := status(ctx)["chainsVerifiedAt"].(*time.Time); got == nil || !got.Equal(proof["at"].(time.Time)) {
		t.Fatal("status omitted or reran the last explicit verification")
	}
}

func TestJournalReadsAlongsideWritersAndPaginates(t *testing.T) {
	f := newTxFixture(t)
	f.event = uuid()
	f.value("INSERT INTO events(id,name,starts,ends) VALUES($1,'Journal pages','2117-01-01','2117-12-31') RETURNING id::text", f.event)
	_, err := f.owner.Exec(t.Context(), `INSERT INTO journal_history(event,target,revision,direction,kind,data,actor)
		SELECT $1,n::text,1,1,'income','{"Label":"Entry","Amount":1}'::jsonb,'leitung' FROM generate_series(1,101) n`, f.event)
	if err != nil {
		t.Fatal(err)
	}
	writer, err := f.owner.Begin(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	defer writer.Rollback(context.Background())
	if _, err = writer.Exec(t.Context(), "SELECT pg_advisory_xact_lock_shared(751025)"); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
	defer cancel()
	page := func(after string) []map[string]any {
		result, err := f.request(ctx, f.app.manage, "/api/manage", map[string]string{"Action": "journal", "After": after})
		if err != nil {
			t.Fatal(err)
		}
		return result.([]map[string]any)
	}
	if legacy := page(""); len(legacy) != 101 || legacy[99]["next"] != nil {
		t.Fatal("a client without a cursor lost part of its journal")
	}
	first := page("0")
	if len(first) != 100 || first[99]["next"] != first[99]["id"] {
		t.Fatal("full journal page did not return a continuation")
	}
	last := page(first[99]["next"].(string))
	if len(last) != 1 || last[0]["next"] != nil || last[0]["id"] == first[99]["id"] {
		t.Fatal("second journal page skipped or repeated entries")
	}
	if n := f.value("SELECT count(*)::text FROM devices WHERE event=$1", f.event); n != "0" {
		t.Fatal("reading the journal created an online device")
	}
}
