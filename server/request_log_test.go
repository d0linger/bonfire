package main

import (
	"bytes"
	"context"
	"errors"
	"log"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
)

// An unexpected error is logged with the route as registered and an ID the
// answer carries, but without the error's text, the URL or its query.
func TestUnexpectedErrorNamesRouteAndRequest(t *testing.T) {
	var logged bytes.Buffer
	log.SetOutput(&logged)
	t.Cleanup(func() { log.SetOutput(os.Stderr) })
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
	var logged bytes.Buffer
	log.SetOutput(&logged)
	t.Cleanup(func() { log.SetOutput(os.Stderr) })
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
