package main

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

// Only the fixed action and object reference enter the shared audit feed.
// The database appends the explanation and its parent in one statement.
func auditDecision(ctx context.Context, tx pgx.Tx, event, user, action, subject, reason string) error {
	reason = strings.TrimFunc(reason, browserSpace) // as short counted it
	if reason == "" {
		_, err := tx.Exec(ctx, "INSERT INTO audit(event,username,action,subject) VALUES(nullif($1,'')::uuid,$2,$3,$4)", event, user, action, subject)
		return err
	}
	if len(reason) > 65536 {
		return fail("The decision explanation exceeds 64 KiB.")
	}
	_, err := tx.Exec(ctx, "SELECT record_audit_decision(nullif($1,'')::uuid,$2,$3,$4,$5)", event, user, action, subject, reason)
	return err
}

func (a *app) adminDecision(ctx context.Context, _ http.ResponseWriter, r *http.Request) (any, error) {
	// The GET route also answers HEAD, which would record a disclosure
	// without returning the explanation.
	if r.Method != http.MethodGet {
		return nil, problem{405, "Open the decision with GET."}
	}
	if r.Header.Get("Authorization") != "" {
		return nil, problem{401, "Sign in with your personal account."}
	}
	// A read-only check of the administrator session; it takes no row locks,
	// so nothing is held while the disclosure role answers.
	tx, err := a.db.BeginTx(ctx, pgx.TxOptions{AccessMode: pgx.ReadOnly})
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	if _, err = accountManager(ctx, tx, r, false); err != nil {
		return nil, err
	}
	id, err := strconv.ParseInt(r.URL.Query().Get("id"), 10, 64)
	if err != nil || id < 1 {
		return nil, fail("Invalid decision reference.")
	}
	// Only the dedicated disclosure role may call the definer function. It
	// checks the administrator session by its stored digest (the cookie never
	// reaches the database) and writes the receipt in the same autocommitted
	// statement, so it is committed before the text reaches this process.
	c, err := r.Cookie("bonfire_session")
	if err != nil {
		return nil, problem{401, "Sign in to continue."}
	}
	var reason *string
	if err = a.disclosure.QueryRow(ctx, "SELECT public.disclose_decision_explanation($1::bigint,$2::bytea)", id, hash(c.Value)).Scan(&reason); err != nil {
		var refused *pgconn.PgError
		var unreachable *pgconn.ConnectError
		switch {
		case errors.As(err, &unreachable):
			return nil, problem{503, "Decision review is unavailable. Ask the operator to check the bonfire_disclosure database role."}
		case errors.As(err, &refused) && refused.Code == "P0001":
			return nil, problem{401, "Your session has expired."}
		}
		return nil, err
	}
	if reason == nil {
		return nil, problem{404, "No protected explanation exists for this decision."}
	}
	return map[string]string{"explanation": *reason}, nil
}
