package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgconn"
)

// A refusal names its field and code to a client that accepts JSON, and stays
// plain text for any other, with the same message and status.
func TestRefusalNamesItsField(t *testing.T) {
	mux := http.NewServeMux()
	mux.HandleFunc("POST /api/named", route(func(context.Context, http.ResponseWriter, *http.Request) (any, error) {
		return nil, failField("Amount", "amount_invalid", "Enter a valid amount in cents.")
	}))
	mux.HandleFunc("POST /api/plain", route(func(context.Context, http.ResponseWriter, *http.Request) (any, error) {
		return nil, fail("Invalid denominations.")
	}))
	ask := func(path, accept string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(http.MethodPost, path, strings.NewReader("{}"))
		if accept != "" {
			r.Header.Set("Accept", accept)
		}
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		return w
	}
	var answer map[string]string
	w := ask("/api/named", "application/json")
	if w.Code != 422 || !strings.HasPrefix(w.Header().Get("Content-Type"), "application/json") || json.Unmarshal(w.Body.Bytes(), &answer) != nil {
		t.Fatalf("named refusal: %d %q %q", w.Code, w.Header().Get("Content-Type"), w.Body.String())
	}
	if answer["field"] != "Amount" || answer["code"] != "amount_invalid" || answer["message"] != "Enter a valid amount in cents." {
		t.Fatalf("named refusal answered %v", answer)
	}
	// JSON with a quality of zero is refused JSON: the client gets plain text.
	for _, accept := range []string{"application/json;q=0, text/plain", "text/plain", "application/jsonp", "application/json;q=NaN", "application/json;q=2"} {
		if w = ask("/api/named", accept); strings.HasPrefix(w.Header().Get("Content-Type"), "application/json") {
			t.Fatalf("Accept %q got JSON", accept)
		}
	}
	if w = ask("/api/named", "text/html, application/json;q=0.5"); !strings.HasPrefix(w.Header().Get("Content-Type"), "application/json") {
		t.Fatalf("a weighted JSON accept got %q", w.Header().Get("Content-Type"))
	}
	if w = ask("/api/named", ""); w.Code != 422 || strings.TrimSpace(w.Body.String()) != "Enter a valid amount in cents." {
		t.Fatalf("plain client got %d %q", w.Code, w.Body.String())
	}
	answer = nil
	if w = ask("/api/plain", "application/json"); json.Unmarshal(w.Body.Bytes(), &answer) != nil || answer["message"] != "Invalid denominations." || answer["field"] != "" {
		t.Fatalf("unnamed refusal answered %q", w.Body.String())
	}
	// Code that looks for the problem inside still finds it.
	var p problem
	if !errors.As(failField("To", "x", "m"), &p) || p.code != 422 || p.message != "m" {
		t.Fatalf("the problem inside a field refusal is %+v", p)
	}
}

// A request that only met another one says so in its code: the page sends the
// same entry again instead of taking the answer for a refusal.
func TestInterruptedIsNoRefusal(t *testing.T) {
	for _, state := range []string{"40P01", "40001", "55P03"} {
		r := httptest.NewRequest(http.MethodPost, "/api/met", strings.NewReader("{}"))
		r.Header.Set("Accept", "application/json")
		w := httptest.NewRecorder()
		route(func(context.Context, http.ResponseWriter, *http.Request) (any, error) {
			return nil, &pgconn.PgError{Code: state}
		})(w, r)
		var answer map[string]string
		if w.Code != http.StatusConflict || json.Unmarshal(w.Body.Bytes(), &answer) != nil || answer["code"] != "interrupted" || answer["field"] != "" || answer["message"] == "" {
			t.Fatalf("%s answered %d %q", state, w.Code, w.Body.String())
		}
	}
}
