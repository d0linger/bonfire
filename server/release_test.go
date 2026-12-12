package main

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestRelease(t *testing.T) {
	defer func(commit, date string) { releaseCommit, releaseDate = commit, date }(releaseCommit, releaseDate)
	for _, c := range []struct{ commit, date, want string }{
		{"", "", ""},
		{"not-a-commit", "2026-12-12", ""},
		{"d108cbd", "", "d108cbd"},
		{"d108cbd5e0a1b2c3d4e5f60718293a4b5c6d7e8f", "2026-12-12", "d108cbd · 2026-12-12"},
	} {
		releaseCommit, releaseDate = c.commit, c.date
		if got := release(); got != c.want {
			t.Errorf("%q %q: %q, want %q", c.commit, c.date, got, c.want)
		}
	}
}

// Every API answer, also a refusal or one a handler writes itself, names the
// release in ASCII, as a header is read as Latin-1: the page decodes it.
// Static files carry none.
func TestReleaseHeader(t *testing.T) {
	defer func(commit, date string) { releaseCommit, releaseDate = commit, date }(releaseCommit, releaseDate)
	releaseCommit, releaseDate = "d108cbd", "2026-12-12"
	saved := route(func(context.Context, http.ResponseWriter, *http.Request) (any, error) {
		return map[string]bool{"saved": true}, nil
	})
	refused := route(func(context.Context, http.ResponseWriter, *http.Request) (any, error) {
		return nil, errors.New("refused")
	})
	proxied := func(w http.ResponseWriter, _ *http.Request) {
		http.Error(w, "A personal session is required.", http.StatusUnauthorized)
	}
	static := func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte("static")) }
	for _, c := range []struct {
		path    string
		handler http.HandlerFunc
		want    string
	}{
		{"/api/online", saved, "d108cbd%20%C2%B7%202026-12-12"},
		{"/api/online", refused, "d108cbd%20%C2%B7%202026-12-12"},
		{"/api/admin/backup", proxied, "d108cbd%20%C2%B7%202026-12-12"},
		{"/app.js", static, ""},
	} {
		w := httptest.NewRecorder()
		frontDoor(c.handler).ServeHTTP(w, httptest.NewRequest(http.MethodPost, c.path, nil))
		if got := w.Header().Get("X-Bonfire-Release"); got != c.want {
			t.Errorf("%s: release header %q, want %q", c.path, got, c.want)
		}
		if w.Header().Get("X-Content-Type-Options") != "nosniff" {
			t.Errorf("%s: no nosniff", c.path)
		}
	}
}
