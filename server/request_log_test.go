package main

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
)

// An unexpected error is logged with the route as registered and an ID the
// answer carries, but without the error's text, the URL or its query.
func TestUnexpectedErrorNamesRouteAndRequest(t *testing.T) {
	logged := captureLog(t)
	mux := http.NewServeMux()
	mux.HandleFunc("POST /api/failure", route(func(context.Context, http.ResponseWriter, *http.Request) (any, error) {
		return nil, errors.New("private detail of the failure")
	}))
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/api/failure?name=private-query", strings.NewReader("{}")))
	id := w.Header().Get("X-Request-ID")
	line := logged.String()
	if w.Code != http.StatusInternalServerError || len(id) != 36 {
		t.Fatalf("answered %d with request ID %q", w.Code, id)
	}
	if !strings.Contains(line, `route="POST /api/failure"`) || !strings.Contains(line, "id="+id) || !strings.Contains(line, "class=*errors.errorString") {
		t.Fatalf("log line lacks route, ID or class: %q", line)
	}
	if strings.Contains(line, "private") {
		t.Fatalf("log line holds request or error details: %q", line)
	}
}

// The sign-in picture is served outside route, but a database failure goes
// through it: the answer carries the ID that the log line names.
func TestSignInPictureFailureNamesRequest(t *testing.T) {
	logged := captureLog(t)
	// Nothing listens on port 1, so every query fails without a database.
	pool, err := pgxpool.New(t.Context(), "postgres://nobody@127.0.0.1:1/none?connect_timeout=1")
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	mux := http.NewServeMux()
	(&app{db: pool}).registerAppearance(mux)
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/appearance/file/"+strings.Repeat("ab", 32), nil))
	id := w.Header().Get("X-Request-ID")
	line := logged.String()
	if w.Code != http.StatusInternalServerError || len(id) != 36 {
		t.Fatalf("answered %d with request ID %q", w.Code, id)
	}
	if !strings.Contains(line, `route="GET /api/appearance/file/{digest}"`) || !strings.Contains(line, "id="+id) {
		t.Fatalf("log line lacks route or ID: %q", line)
	}
}

// captureLog sends the log to a buffer as text for the test's duration.
func captureLog(t *testing.T) *bytes.Buffer {
	var logged bytes.Buffer
	previous := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&logged, nil)))
	t.Cleanup(func() { slog.SetDefault(previous) })
	return &logged
}

// observe names every request, answers a panic with a 500 that carries the
// ID, and logs the route and status without the query.
func TestObserveNamesRequestsAndCatchesPanics(t *testing.T) {
	logged := captureLog(t)
	mux := http.NewServeMux()
	mux.HandleFunc("POST /api/panic", func(http.ResponseWriter, *http.Request) { panic("private detail of the panic") })
	var seen string
	mux.HandleFunc("GET /api/fine", func(w http.ResponseWriter, r *http.Request) {
		seen = requestID(r.Context())
		w.WriteHeader(http.StatusNoContent)
	})
	handler := observe(mux)
	w := httptest.NewRecorder()
	handler.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/api/panic?name=private-query", strings.NewReader("{}")))
	id := w.Header().Get("X-Request-ID")
	if w.Code != http.StatusInternalServerError || len(id) != 36 {
		t.Fatalf("a panic answered %d with request ID %q", w.Code, id)
	}
	line := logged.String()
	if !strings.Contains(line, `msg="request panicked"`) || !strings.Contains(line, `route="POST /api/panic"`) || !strings.Contains(line, "id="+id) || !strings.Contains(line, "status=500") {
		t.Fatalf("log lacks the panic, route, ID or status: %q", line)
	}
	if strings.Contains(line, "private") {
		t.Fatalf("log holds the panic value or the query: %q", line)
	}
	logged.Reset()
	w = httptest.NewRecorder()
	handler.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/fine", nil))
	if seen == "" || seen != w.Header().Get("X-Request-ID") {
		t.Fatalf("the handler saw request ID %q, the answer names %q", seen, w.Header().Get("X-Request-ID"))
	}
	if !strings.Contains(logged.String(), "status=204") || !strings.Contains(logged.String(), `route="GET /api/fine"`) {
		t.Fatalf("the request line lacks status or route: %q", logged.String())
	}
	// A handler that breaks off its answer still leaves a line with its ID,
	// and the abort reaches the server, which closes the connection.
	mux.HandleFunc("GET /api/abort", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
		panic(http.ErrAbortHandler)
	})
	logged.Reset()
	w = httptest.NewRecorder()
	func() {
		defer func() {
			if value := recover(); value != http.ErrAbortHandler {
				t.Fatalf("the abort became %v", value)
			}
		}()
		handler.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/abort", nil))
	}()
	if line := logged.String(); !strings.Contains(line, `msg="request aborted"`) || !strings.Contains(line, "id="+w.Header().Get("X-Request-ID")) || !strings.Contains(line, `route="GET /api/abort"`) {
		t.Fatalf("an aborted request left %q", line)
	}
	// A route inside observe answers its failure with observe's ID.
	mux.HandleFunc("GET /api/failure", route(func(context.Context, http.ResponseWriter, *http.Request) (any, error) {
		return nil, errors.New("private")
	}))
	logged.Reset()
	w = httptest.NewRecorder()
	handler.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/failure", nil))
	if ids := w.Header().Values("X-Request-ID"); len(ids) != 1 || !strings.Contains(logged.String(), "id="+ids[0]) {
		t.Fatalf("a failure inside observe names IDs %v: %q", ids, logged.String())
	}
}
