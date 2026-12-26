package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// A failed request says that nothing was changed only while nothing it sent
// can last. A COMMIT whose outcome is open, a statement that stands alone and
// anything stored before the failure keep the answer that leaves it open.
func TestFailureSaysWhetherAnythingChanged(t *testing.T) {
	captureLog(t)
	f := newTxFixture(t)
	config := f.owner.Config()
	config.ConnConfig.Tracer = storeTracer{}
	// The temporary table lives in the one connection.
	config.MinConns, config.MaxConns = 1, 1
	db, err := pgxpool.NewWithConfig(t.Context(), config)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	limits, err := pgxpool.NewWithConfig(t.Context(), limitPoolConfig(f.app.db.Config()))
	if err != nil {
		t.Fatal(err)
	}
	defer limits.Close()
	if _, err = db.Exec(t.Context(), "CREATE TEMP TABLE probe(id int PRIMARY KEY,parent int REFERENCES probe DEFERRABLE INITIALLY DEFERRED)"); err != nil {
		t.Fatal(err)
	}
	failure := errors.New("synthetic failure")
	transaction := func(ctx context.Context, sql string, finish func(pgx.Tx) error) error {
		tx, err := db.Begin(ctx)
		if err != nil {
			t.Error(err)
			return err
		}
		defer tx.Rollback(ctx)
		if _, err = tx.Exec(ctx, sql); err != nil {
			t.Error(err)
			return err
		}
		return finish(tx)
	}
	for name, probe := range map[string]struct {
		method    string
		run       func(context.Context) error
		unchanged bool
		rows      int
	}{
		"failed inside its transaction": {"POST", func(ctx context.Context) error {
			return transaction(ctx, "INSERT INTO probe VALUES(1)", func(pgx.Tx) error { return failure })
		}, true, 0},
		"panicked inside its transaction": {"POST", func(ctx context.Context) error {
			return transaction(ctx, "INSERT INTO probe VALUES(1)", func(pgx.Tx) error { panic("synthetic") })
		}, true, 0},
		"only read": {"POST", func(ctx context.Context) error {
			_, err := db.Exec(ctx, " SELECT\nid FROM probe")
			return errors.Join(err, failure)
		}, true, 0},
		"sent nothing": {"POST", func(context.Context) error { return failure }, true, 0},
		"commit refused": {"POST", func(ctx context.Context) error {
			return transaction(ctx, "INSERT INTO probe VALUES(1,2)", func(tx pgx.Tx) error { return tx.Commit(ctx) })
		}, false, 0},
		"failed after its commit": {"POST", func(ctx context.Context) error {
			return transaction(ctx, "INSERT INTO probe VALUES(1)", func(tx pgx.Tx) error { return errors.Join(tx.Commit(ctx), failure) })
		}, false, 1},
		"panicked after its commit": {"POST", func(ctx context.Context) error {
			return transaction(ctx, "INSERT INTO probe VALUES(1)", func(tx pgx.Tx) error {
				if err := tx.Commit(ctx); err != nil {
					return err
				}
				panic("synthetic")
			})
		}, false, 1},
		"wrote outside a transaction": {"POST", func(ctx context.Context) error {
			_, err := db.Exec(ctx, "INSERT INTO probe VALUES(1)")
			return errors.Join(err, failure)
		}, false, 1},
		"wrote from a query": {"POST", func(ctx context.Context) error {
			_, err := db.Exec(ctx, "WITH x AS(INSERT INTO probe VALUES(1) RETURNING id) SELECT id FROM x")
			return errors.Join(err, failure)
		}, false, 1},
		"counted a wrong code": {"POST", func(ctx context.Context) error {
			if _, err := limits.Exec(ctx, "SELECT record_otp_failure($1,'leitung')", []byte(uuid())); err != nil {
				t.Error(err)
			}
			return failure
		}, false, 0},
		"sent the worker a job": {"POST", func(ctx context.Context) error {
			mayStore(ctx)
			return failure
		}, false, 0},
		"was a reading": {"GET", func(context.Context) error { return failure }, false, 0},
	} {
		t.Run(name, func(t *testing.T) {
			if _, err := db.Exec(t.Context(), "TRUNCATE probe"); err != nil {
				t.Fatal(err)
			}
			w := httptest.NewRecorder()
			r := httptest.NewRequest(probe.method, "/api/probe", nil)
			r.Header.Set("Accept", "application/json")
			observe(route(func(ctx context.Context, _ http.ResponseWriter, _ *http.Request) (any, error) {
				return nil, probe.run(ctx)
			})).ServeHTTP(w, r)
			var answer struct{ Message, Code string }
			if err := json.Unmarshal(w.Body.Bytes(), &answer); err != nil || w.Code != http.StatusInternalServerError {
				t.Fatalf("answered %d %q: %v", w.Code, w.Body, err)
			}
			if said := answer.Code == "unchanged"; said != probe.unchanged || said != strings.Contains(answer.Message, "This attempt changed nothing.") {
				t.Fatalf("answered %q %q", answer.Code, answer.Message)
			}
			var rows int
			if err := db.QueryRow(t.Context(), "SELECT count(*) FROM probe").Scan(&rows); err != nil || rows != probe.rows {
				t.Fatalf("%d rows stored, want %d: %v", rows, probe.rows, err)
			}
		})
	}
}

// Without observe nobody notes what a request sends, so no answer promises
// that nothing was changed.
func TestUnwatchedFailurePromisesNothing(t *testing.T) {
	captureLog(t)
	w := httptest.NewRecorder()
	r := httptest.NewRequest(http.MethodPost, "/api/probe", nil)
	r.Header.Set("Accept", "application/json")
	route(func(context.Context, http.ResponseWriter, *http.Request) (any, error) {
		return nil, problem{http.StatusServiceUnavailable, "Synthetic refusal."}
	}).ServeHTTP(w, r)
	if w.Code != http.StatusServiceUnavailable || strings.Contains(w.Body.String(), "unchanged") {
		t.Fatalf("answered %d %s", w.Code, w.Body)
	}
}

// pgx reports a batch and a bulk copy to a tracer through interfaces of their
// own, which storeTracer does not have. The server uses neither; one added
// later has to be noted there first, or a failure after it promises too much.
func TestNothingIsStoredUntraced(t *testing.T) {
	files, err := filepath.Glob("*.go")
	if err != nil || len(files) == 0 {
		t.Fatal(files, err)
	}
	for _, name := range files {
		if strings.HasSuffix(name, "_test.go") {
			continue
		}
		source, err := os.ReadFile(name)
		if err != nil {
			t.Fatal(err)
		}
		for _, call := range []string{".SendBatch(", ".CopyFrom("} {
			if strings.Contains(string(source), call) {
				t.Errorf("%s uses %s), which storeTracer does not see", name, call)
			}
		}
	}
}
