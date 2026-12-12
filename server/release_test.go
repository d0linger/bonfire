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

// Every answer, also a refusal, names the release in ASCII, as a header is
// read as Latin-1: the page decodes it.
func TestReleaseHeader(t *testing.T) {
	defer func(commit, date string) { releaseCommit, releaseDate = commit, date }(releaseCommit, releaseDate)
	releaseCommit, releaseDate = "d108cbd", "2026-12-12"
	answers := map[string]endpoint{
		"saved": func(context.Context, http.ResponseWriter, *http.Request) (any, error) {
			return map[string]bool{"saved": true}, nil
		},
		"refused": func(context.Context, http.ResponseWriter, *http.Request) (any, error) {
			return nil, errors.New("refused")
		},
	}
	for name, fn := range answers {
		w := httptest.NewRecorder()
		route(fn)(w, httptest.NewRequest(http.MethodPost, "/api/online", nil))
		if got := w.Header().Get("X-Bonfire-Release"); got != "d108cbd%20%C2%B7%202026-12-12" {
			t.Errorf("%s: release header %q", name, got)
		}
	}
}
