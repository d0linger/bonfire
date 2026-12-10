package main

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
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
	req := httptest.NewRequest("POST", "/api/online?event="+f.event, nil)
	req.AddCookie(&http.Cookie{Name: "bonfire_session", Value: f.cookie})
	if _, err = workspaceAccess(t.Context(), writer, req, f.event, false); err != nil {
		t.Fatal(err)
	}
	var pending string
	if err = writer.QueryRow(t.Context(), `INSERT INTO journal_history(event,target,revision,direction,kind,data,actor)
		VALUES($1,'pending',1,1,'income','{"Label":"Pending","Amount":1}','leitung') RETURNING id::text`, f.event).Scan(&pending); err != nil {
		t.Fatal(err)
	}
	// A second application writer must wait before it can allocate a higher ID.
	other, err := f.app.db.Begin(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	defer other.Rollback(context.Background())
	if _, err = other.Exec(t.Context(), "SET LOCAL lock_timeout='250ms'"); err != nil {
		t.Fatal(err)
	}
	var lockErr *pgconn.PgError
	if _, err = lockOnline(t.Context(), other, req); !errors.As(err, &lockErr) || lockErr.Code != "55P03" {
		t.Fatalf("expected the second journal writer to wait for the event lock, got %v", err)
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
	// A request without a cursor would read the whole history at once.
	var refused problem
	if _, err := f.request(ctx, f.app.manage, "/api/manage", map[string]string{"Action": "journal"}); !errors.As(err, &refused) || refused.code != http.StatusUnprocessableEntity {
		t.Fatalf("a journal request without a cursor was not refused: %v", err)
	}
	first := page("0")
	if len(first) != 100 || first[99]["next"] != first[99]["id"] {
		t.Fatal("full journal page did not return a continuation")
	}
	if err := writer.Commit(t.Context()); err != nil {
		t.Fatal(err)
	}
	last := page(first[99]["next"].(string))
	if len(last) != 2 || last[1]["next"] != nil || last[0]["id"] == first[99]["id"] || last[1]["id"] != pending {
		t.Fatal("second journal page skipped or repeated entries")
	}
	if n := f.value("SELECT count(*)::text FROM devices WHERE event=$1", f.event); n != "0" {
		t.Fatal("reading the journal created an online device")
	}
}
