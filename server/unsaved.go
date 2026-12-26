package main

import (
	"context"
	"net/http"
	"strings"
	"sync/atomic"
	"unicode"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Whether a request that failed changed anything is certain in one case: it
// sent no COMMIT, outside a transaction no statement that lasts on its own,
// and no job to the backup worker. PostgreSQL then keeps nothing of it, and
// the answer says so, so the page can leave the form as it is. Every other
// failure stays unconfirmed, as an answer that got lost does: a COMMIT that
// ended in an error may have taken effect.

type storeKey struct{}

// watchStores lets storeTracer note what a request sends.
func watchStores(ctx context.Context) context.Context {
	return context.WithValue(ctx, storeKey{}, new(atomic.Bool))
}

// mayStore notes that the request sends something that can last.
func mayStore(ctx context.Context) {
	if sent, watched := ctx.Value(storeKey{}).(*atomic.Bool); watched {
		sent.Store(true)
	}
}

// unchanged: a request meant to change something, which certainly did not.
func unchanged(r *http.Request) bool {
	sent, watched := r.Context().Value(storeKey{}).(*atomic.Bool)
	return watched && !sent.Load() && r.Method != http.MethodGet && r.Method != http.MethodHead
}

// unexpected words a failure that has no message of its own. It speaks of this
// attempt alone: an earlier one whose answer was lost may have been stored.
func unexpected(r *http.Request, message string) problem {
	if unchanged(r) {
		message = "The server could not carry this out. This attempt changed nothing. Try again."
	}
	return problem{http.StatusInternalServerError, message}
}

type storeTracer struct{}

func (storeTracer) TraceQueryStart(ctx context.Context, conn *pgx.Conn, q pgx.TraceQueryStartData) context.Context {
	command := strings.TrimSpace(q.SQL)
	if end := strings.IndexFunc(command, unicode.IsSpace); end > 0 {
		command = command[:end]
	}
	switch strings.ToLower(command) {
	case "commit":
		mayStore(ctx)
	case "begin", "rollback", "select":
		// A SELECT stores nothing here: the functions that do, called outside
		// a transaction, belong to the sign-in limits (limitTracer).
	default:
		if conn.PgConn().TxStatus() == 'I' {
			mayStore(ctx)
		}
	}
	return ctx
}

func (storeTracer) TraceQueryEnd(context.Context, *pgx.Conn, pgx.TraceQueryEndData) {}

// limitTracer: each call on the pool of the sign-in limits reads as a SELECT,
// but counts an attempt for good, and the tenth wrong code goes into the audit
// log.
type limitTracer struct{ storeTracer }

func (limitTracer) TraceQueryStart(ctx context.Context, _ *pgx.Conn, _ pgx.TraceQueryStartData) context.Context {
	mayStore(ctx)
	return ctx
}

// limitPoolConfig derives the pool of the sign-in limits from the runtime
// pool's configuration. A login transaction may already occupy a normal
// connection: what is counted commits on its own, so a rejected sign-in keeps
// its limits.
func limitPoolConfig(runtime *pgxpool.Config) *pgxpool.Config {
	runtime.MaxConns = 2
	runtime.ConnConfig.Tracer = limitTracer{}
	return runtime
}
