package main

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5"
)

// Only the fixed action and object reference enter the shared audit feed.
// The database appends the explanation and its parent in one statement.
func auditDecision(ctx context.Context, tx pgx.Tx, event, user, action, subject, reason string) error {
	reason = strings.TrimSpace(reason)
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
	if r.Header.Get("Authorization") != "" {
		return nil, problem{401, "Sign in with your personal account."}
	}
	tx, err := a.db.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	user, err := accountManager(ctx, tx, r, true)
	if err != nil {
		return nil, err
	}
	id, err := strconv.ParseInt(r.URL.Query().Get("id"), 10, 64)
	if err != nil || id < 1 {
		return nil, fail("Invalid decision reference.")
	}
	var reason string
	if err = tx.QueryRow(ctx, "SELECT explanation FROM decision_evidence WHERE audit_id=$1", id).Scan(&reason); errors.Is(err, pgx.ErrNoRows) {
		return nil, problem{404, "No protected explanation exists for this decision."}
	} else if err != nil {
		return nil, err
	}
	if _, err = tx.Exec(ctx, "INSERT INTO audit(event,username,action,subject) SELECT event,$2,'Decision explanation viewed',id::text FROM audit WHERE id=$1", id, user); err != nil {
		return nil, err
	}
	return map[string]string{"explanation": reason}, tx.Commit(ctx)
}
