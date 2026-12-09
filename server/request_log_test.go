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
