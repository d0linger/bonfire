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

// signInPolicy is what the installation asks of every sign-in, and whether anyone can send a receipt without one.
type signInPolicy struct {
	Minutes    int
	SecondStep string
	// Whether receipts can be asked for by link (receipt_requests.go).
	ReceiptLinks bool
}

func readSignInPolicy(ctx context.Context, tx pgx.Tx) (signInPolicy, error) {
	p := signInPolicy{Minutes: defaultSessionMinutes, SecondStep: "voluntary"}
	err := tx.QueryRow(ctx, "SELECT minutes,second_step,receipt_links FROM session_policy").Scan(&p.Minutes, &p.SecondStep, &p.ReceiptLinks)
	if errors.Is(err, pgx.ErrNoRows) {
		err = nil
	}
	return p, err
}

// changeSignInPolicy runs one change of it. A longer session, fewer second steps
// or links weaken a control, so the administrator confirms with their password, and
// with a code where they have an authenticator, as for a change to an account.
// Its lock is the one of account changes: two administrators' changes queue, so
// the journal names what each one replaced.
func (a *app) changeSignInPolicy(ctx context.Context, r *http.Request, password, code string, change func(tx pgx.Tx, actor string, before signInPolicy) error) error {
	tx, err := a.db.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(context.Background())
	if err = requireSession(ctx, tx, r, true); err != nil {
		return err
	}
	if _, err = tx.Exec(ctx, "SELECT pg_advisory_xact_lock(751025)"); err != nil {
		return err
	}
	actor, err := accountManager(ctx, tx, r, true)
	if err != nil {
		return err
	}
	if err = a.verifyAdminProof(ctx, tx, r, password, code); err != nil {
		return err
	}
	before, err := readSignInPolicy(ctx, tx)
	if err != nil {
		return err
	}
	if err = change(tx, actor, before); err != nil {
		return err
	}
	// Also without a change it keeps what the proof recorded, such as a used code.
	return tx.Commit(ctx)
}

// changeSessionPolicy sets how long a sign-in lasts.
func (a *app) changeSessionPolicy(ctx context.Context, _ http.ResponseWriter, r *http.Request) (any, error) {
	var q sessionPolicyChange
	if err := read(r, &q); err != nil {
		return nil, err
	}
	if !slices.Contains(sessionChoices, q.Minutes) {
		return nil, fail("Choose one of the offered session durations.")
	}
	return map[string]int{"sessionMinutes": q.Minutes}, a.changeSignInPolicy(ctx, r, q.CurrentPassword, q.Code, func(tx pgx.Tx, actor string, before signInPolicy) error {
		if before.Minutes == q.Minutes {
			return nil
		}
		if _, err := tx.Exec(ctx, `INSERT INTO session_policy(minutes) VALUES($1)
			ON CONFLICT (scope) DO UPDATE SET minutes=EXCLUDED.minutes,changed_at=now()`, q.Minutes); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, "INSERT INTO audit(username,action,subject) VALUES($1,'Sitzungsdauer geändert',$2)", actor, fmt.Sprintf("%d → %d min", before.Minutes, q.Minutes))
		return err
	})
}
