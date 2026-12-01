package main

import (
	"context"
	"github.com/jackc/pgx/v5"
	"strings"
)

// The partial assessment records a known gap. Only the device can seal its own sequence.
func incidentAction(ctx context.Context, tx pgx.Tx, d device, action, target, reason string) (any, error) {
	reason = strings.TrimSpace(reason)
	if !idPattern.MatchString(target) || target == d.ID || len(reason) < 5 || len(reason) > 1000 {
		return nil, fail("Select a different device and explain your decision.")
	}
	var state, label, previous string
	switch action {
	case "incident":
		state = "missing"
		label = "Gerät vermisst"
		previous = ""
	case "incomplete":
		state = "incomplete"
		label = "Ausnahmeentscheid – Abschluss unvollständig"
		previous = "missing"
	case "return":
		state = "returning"
		label = "Gerät zurück – ausstehende Vorgänge einzeln prüfen"
	default:
		return nil, fail("Unknown incident decision.")
	}
	if d.Role != roleAdmin {
		return nil, problem{403, "Administrator access required."}
	}
	var seq int64
	// Older number reports use this column as a presence marker. Keep the
	// submitted explanation exclusively in the protected decision store.
	err := tx.QueryRow(ctx, `UPDATE devices SET incident_state=$1,incident=CASE WHEN $1='missing' THEN $2 ELSE incident END,
 expires=CASE WHEN $1='missing' THEN now() ELSE expires END WHERE id=$3 AND event=$4 AND NOT online_actor AND NOT sealed
 AND (incident_state=$5 AND $1<>'returning' OR $1='returning' AND incident_state IN ('missing','incomplete'))
 RETURNING last_seq`, state, auditWithheld, target, d.Event, previous).Scan(&seq)
	if err == pgx.ErrNoRows {
		return nil, fail("This decision does not match the device's current state.")
	}
	if err != nil {
		return nil, err
	}
	if err = auditDecision(ctx, tx, d.Event, d.User, label+" · "+auditWithheld, target, reason); err != nil {
		return nil, err
	}
	return seq, tx.Commit(ctx)
}
