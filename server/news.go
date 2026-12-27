package main

import (
	"context"
	"net/http"
)

// news remembers for each account up to which edition it has read what changed
// in BONFIRE (migrations/068.sql). The news themselves are part of the page.
func (a *app) news(ctx context.Context, _ http.ResponseWriter, r *http.Request) (any, error) {
	user, _, err := a.auth(ctx, r)
	if err != nil {
		return nil, err
	}
	// None for an account created since: it has read nothing, and nothing is new to it.
	query, args := "SELECT (SELECT edition FROM news_seen WHERE username=$1)", []any{user}
	if r.Method == http.MethodPost {
		var q struct{ Seen int }
		if err = read(r, &q); err != nil {
			return nil, err
		}
		if q.Seen < 1 || q.Seen > 100000 {
			return nil, fail("Invalid news edition.")
		}
		// A page of an earlier release never brings read news back.
		query, args = `INSERT INTO news_seen(username,edition) VALUES($1,$2)
			ON CONFLICT (username) DO UPDATE SET edition=greatest(news_seen.edition,EXCLUDED.edition) RETURNING edition`, []any{user, q.Seen}
	}
	var seen *int
	if err = a.db.QueryRow(ctx, query, args...).Scan(&seen); err != nil {
		return nil, err
	}
	return map[string]*int{"seen": seen}, nil
}
