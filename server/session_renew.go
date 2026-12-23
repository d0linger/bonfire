package main

import (
	"context"
	"errors"
	"net/http"

	"github.com/jackc/pgx/v5"
)

// sessionCap is the longest a sign-in lasts however often it is renewed: the
// longest duration an administrator can choose.
const sessionCap = "12 hours"

// sessionState tells the page how many seconds its sign-in has left, so it can
// warn before the end. A POST renews it for the installation's duration from
// now, never beyond the cap from the sign-in: only on the person's own request,
// as activity alone does not keep a sign-in.
func (a *app) sessionState(ctx context.Context, w http.ResponseWriter, r *http.Request) (any, error) {
	cookie, err := r.Cookie("bonfire_session")
	if err != nil {
		return nil, problem{401, "Sign in again."}
	}
	tx, err := a.db.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	query := `SELECT ceil(extract(epoch FROM s.expires-now()))::int,s.expires<s.started_at+interval '` + sessionCap + `'
		FROM sessions s JOIN users u ON u.name=s.username
		WHERE s.token=$1 AND s.expires>now() AND u.active AND NOT u.password_change_required`
	if r.Method == http.MethodPost {
		// The clock is read once the session is locked.
		query = `UPDATE sessions s SET expires=greatest(s.expires,least(clock_timestamp()+make_interval(mins=>coalesce((SELECT minutes FROM session_policy),$2)),
			s.started_at+interval '` + sessionCap + `'))
		FROM users u WHERE u.name=s.username AND s.token=$1 AND s.expires>clock_timestamp() AND u.active AND NOT u.password_change_required
		RETURNING ceil(extract(epoch FROM s.expires-clock_timestamp()))::int,s.expires<s.started_at+interval '` + sessionCap + `'`
	}
	args := []any{hash(cookie.Value)}
	if r.Method == http.MethodPost {
		args = append(args, defaultSessionMinutes)
		// The session is locked before its end is read, in the order
		// lockLiveSession takes, so a wait for it cannot renew a sign-in that
		// ended meanwhile.
		var actor string
		err = tx.QueryRow(ctx, "SELECT u.name FROM users u JOIN sessions s ON s.username=u.name WHERE s.token=$1 FOR KEY SHARE OF u", args[0]).Scan(&actor)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, problem{401, "Sign in again."}
		}
		if err != nil {
			return nil, err
		}
		if err = setAuditActor(ctx, tx, actor); err != nil {
			return nil, err
		}
		if _, err = tx.Exec(ctx, "SELECT 1 FROM sessions WHERE token=$1 FOR NO KEY UPDATE", args[0]); err != nil {
			return nil, err
		}
	}
	var seconds int
	var renewable bool
	err = tx.QueryRow(ctx, query, args...).Scan(&seconds, &renewable)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, problem{401, "Sign in again."}
	}
	if err != nil {
		return nil, err
	}
	if err = tx.Commit(ctx); err != nil {
		return nil, err
	}
	// The cookie lasts as long as the renewed session.
	if r.Method == http.MethodPost {
		setAccountSessionCookie(w, r, cookie.Value, seconds)
	}
	return map[string]any{"seconds": seconds, "renewable": renewable}, nil
}
