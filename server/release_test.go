package main

import "testing"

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
