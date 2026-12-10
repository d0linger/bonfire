package main

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"slices"

	"github.com/jackc/pgx/v5"
)

// defaultSessionMinutes is how long a sign-in lasts until an administrator
// chooses another duration.
const defaultSessionMinutes = 30

// sessionChoices are the durations an administrator can choose, in minutes.
// The migration's check holds the same list.
var sessionChoices = []int{30, 60, 120, 240, 480, 720}

type sessionPolicyChange struct {
	Minutes               int
	CurrentPassword, Code string
}

// sessionMinutes is the installation's session duration.
func sessionMinutes(ctx context.Context, tx pgx.Tx) (int, error) {
	minutes := defaultSessionMinutes
	err := tx.QueryRow(ctx, "SELECT minutes FROM session_policy").Scan(&minutes)
	if errors.Is(err, pgx.ErrNoRows) {
		err = nil
	}
	return minutes, err
}

// changeSessionPolicy sets how long a sign-in lasts. A longer session weakens
// a control, so the administrator confirms with their password, and with a
// second factor where they have one, as for a change to an account.
func (a *app) changeSessionPolicy(ctx context.Context, _ http.ResponseWriter, r *http.Request) (any, error) {
	var q sessionPolicyChange
	if err := read(r, &q); err != nil {
		return nil, err
	}
	if !slices.Contains(sessionChoices, q.Minutes) {
		return nil, fail("Choose one of the offered session durations.")
	}
	tx, err := a.db.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(context.Background())
	if err = requireSession(ctx, tx, r, true); err != nil {
		return nil, err
	}
	actor, err := accountManager(ctx, tx, r, true)
	if err != nil {
		return nil, err
	}
	if err = a.verifyAdminProof(ctx, tx, r, q.CurrentPassword, q.Code); err != nil {
		return nil, err
	}
	// Two administrators' changes queue here, so the journal names the
	// duration each one replaced.
	if _, err = tx.Exec(ctx, "SELECT pg_advisory_xact_lock(hashtextextended('session-policy',0))"); err != nil {
		return nil, err
	}
	before, err := sessionMinutes(ctx, tx)
	if err != nil {
		return nil, err
	}
	// The commit keeps what the proof recorded, such as a used second factor.
	if before == q.Minutes {
		return map[string]int{"sessionMinutes": before}, tx.Commit(ctx)
	}
	if _, err = tx.Exec(ctx, `INSERT INTO session_policy(minutes) VALUES($1)
		ON CONFLICT (scope) DO UPDATE SET minutes=EXCLUDED.minutes,changed_at=now()`, q.Minutes); err != nil {
		return nil, err
	}
	if _, err = tx.Exec(ctx, "INSERT INTO audit(username,action,subject) VALUES($1,'Sitzungsdauer geändert',$2)", actor, fmt.Sprintf("%d → %d min", before, q.Minutes)); err != nil {
		return nil, err
	}
	return map[string]int{"sessionMinutes": q.Minutes}, tx.Commit(ctx)
}
