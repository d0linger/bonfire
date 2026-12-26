package main

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"runtime/debug"
	"strings"
	"time"
)

// Logs are JSON lines on standard error. The log package's calls go through
// the same handler, so every line can be read by one parser.
func useJSONLogs() {
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stderr, nil)))
}

type requestIDKey struct{}

// requestID is the ID observe gave the request, or "" outside it.
func requestID(ctx context.Context) string {
	id, _ := ctx.Value(requestIDKey{}).(string)
	return id
}

// statusRecorder notes the status a handler answers with. Unwrap keeps
// http.ResponseController working, which downloads use for their deadlines.
type statusRecorder struct {
	http.ResponseWriter
	status int
}

func (s *statusRecorder) WriteHeader(code int) {
	if s.status == 0 {
		s.status = code
	}
	s.ResponseWriter.WriteHeader(code)
}

func (s *statusRecorder) Write(b []byte) (int, error) {
	if s.status == 0 {
		s.status = http.StatusOK
	}
	return s.ResponseWriter.Write(b)
}

func (s *statusRecorder) Unwrap() http.ResponseWriter { return s.ResponseWriter }

// observe gives every request an ID, in the X-Request-ID header and in its
// context. A panic in a handler becomes a 500 that names the ID, where the
// connection would otherwise just drop and leave a save unconfirmed. API
// requests and every server error end in a log line with method, route
// pattern, status and duration; the URL, its query and bodies are never
// logged.
func observe(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		id := uuid()
		w.Header().Set("X-Request-ID", id)
		r = r.WithContext(watchStores(context.WithValue(r.Context(), requestIDKey{}, id)))
		recorder := &statusRecorder{ResponseWriter: w}
		start := time.Now()
		defer func() {
			if value := recover(); value != nil {
				if value == http.ErrAbortHandler {
					// The handler broke off its answer on purpose, as a download
					// whose source failed: the line names the request, then the
					// connection closes.
					slog.Warn("request aborted", "id", id, "method", r.Method, "route", r.Pattern, "status", recorder.status, "ms", time.Since(start).Milliseconds()) // #nosec G706 -- method and pattern come from the router, not from free request data.
					panic(value)
				}
				failedRequests.Add(1)
				// The type and the stack name the failure; the value may hold request data.
				slog.Error("request panicked", "id", id, "method", r.Method, "route", r.Pattern, "class", fmt.Sprintf("%T", value), "stack", string(debug.Stack())) // #nosec G706 -- r.Pattern is the pattern the route was registered with, never request data.
				if recorder.status != 0 {
					// Part of an answer went out: the connection is closed, so
					// the client sees no complete answer.
					panic(http.ErrAbortHandler)
				}
				recorder.Header().Del("Content-Length")
				writeProblem(recorder, r, unexpected(r, "The server could not complete this request."), nil)
			}
			status := recorder.status
			if status == 0 {
				status = http.StatusOK
			}
			if strings.HasPrefix(r.URL.Path, "/api/") || status >= 500 {
				slog.Info("request", "id", id, "method", r.Method, "route", r.Pattern, "status", status, "ms", time.Since(start).Milliseconds()) // #nosec G706 -- method and pattern come from the router, not from free request data.
			}
		}()
		next.ServeHTTP(recorder, r)
	})
}
