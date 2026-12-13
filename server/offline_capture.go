package main

// The offline capture path: preparing a device, renewing its authorization,
// and signing in a device for a sync. Offline entry is switched off
// (offlineEnabled), so none of this runs; it is kept in this one file so that
// it can be switched on again once offline entry has a specification. The
// device records, their sync and their review stay where they are, because
// online entry uses them too.

import (
	"context"
	"crypto/subtle"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

// registerOfflineCapture adds the routes only a prepared device calls.
func (a *app) registerOfflineCapture(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/prepare", route(a.prepare))
	mux.HandleFunc("POST /api/renew", route(a.renew))
	mux.HandleFunc("POST /api/sync", route(a.syncEvent))
}

func (a *app) prepare(ctx context.Context, w http.ResponseWriter, r *http.Request) (any, error) {
	// The role counts as it stands once the account is locked below.
	name, _, err := a.auth(ctx, r)
	if err != nil {
		return nil, err
	}
	var role string
	var in struct {
		Event, Name  string
		Donor        bool
		DigitalCount *int64
	}
	if err = read(r, &in); err != nil {
		return nil, err
	}
	capacity := int64(1000)
	if in.DigitalCount != nil {
		capacity = *in.DigitalCount
	}
	if capacity < 0 || capacity > 1000 {
		return nil, fail("Select between 0 and 1000 digital numbers.")
	}
	if len(in.Name) < 1 || len(in.Name) > 100 {
		return nil, fail("Enter a device name.")
	}
	tx, err := a.db.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	if err = setAuditActor(ctx, tx, name); err != nil {
		return nil, err
	}
	if _, err = tx.Exec(ctx, "SELECT pg_advisory_xact_lock_shared(751025)"); err != nil {
		return nil, err
	}
	if role, err = lockedRole(ctx, tx, name); err != nil {
		return nil, err
	}
	var e event
	err = tx.QueryRow(ctx, "SELECT id::text,name,starts::text,ends::text,closed,accounts,general_ledger,coalesce(fiscal_year::text,'') FROM events WHERE id=$1 AND ($2 IN ('Admin','Write') OR EXISTS(SELECT 1 FROM grants_event WHERE event=$1 AND username=$3)) FOR UPDATE", in.Event, role, name).Scan(&e.ID, &e.Name, &e.Starts, &e.Ends, &e.Closed, &e.Accounts, &e.General, &e.Year)
	if err != nil || e.Closed {
		return nil, problem{403, "The event is locked or has not been assigned to you."}
	}
	if in.Donor && !keepsBooks(role) {
		return nil, problem{403, "Write access is required for reporting data."}
	}
	id, token := uuid(), secret()
	var block int64
	expiry := time.Now().UTC().Add(72 * time.Hour)
	err = tx.QueryRow(ctx, "INSERT INTO devices(id,username,event,name,secret,expires,donor_access,digital_count) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING block", id, name, e.ID, in.Name, hash(token), expiry, in.Donor, capacity).Scan(&block)
	if err != nil {
		return nil, err
	}
	if err = audit(ctx, tx, e.ID, name, "Gerät vorbereitet", id); err != nil {
		return nil, err
	}
	return map[string]any{"device": id, "user": name, "role": role, "event": e, "token": token, "first": block * 1000, "limit": block*1000 + capacity - 1, "paperLimit": block*1000 + 999, "expires": expiry, "donorAccess": in.Donor}, tx.Commit(ctx)
}

// lockedRole reads the account's role again once the caller holds the
// installation lock. Account changes take that lock exclusively, so a role
// change or deactivation committed while the request waited applies to it.
func lockedRole(ctx context.Context, tx pgx.Tx, name string) (string, error) {
	var role string
	err := tx.QueryRow(ctx, "SELECT role FROM users WHERE name=$1 AND active AND NOT password_change_required", name).Scan(&role)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", problem{401, "Sign-in failed."}
	}
	return role, err
}

func (a *app) renew(ctx context.Context, w http.ResponseWriter, r *http.Request) (any, error) {
	if _, _, ok := r.BasicAuth(); !ok {
		return nil, problem{401, "Sign in again with your personal account."}
	}
	// The role counts as it stands once the account is locked below.
	name, _, err := a.auth(ctx, r)
	if err != nil {
		return nil, err
	}
	var role string
	var q struct{ Device, Proof, Next string }
	if err = read(r, &q); err != nil {
		return nil, err
	}
	if !idPattern.MatchString(q.Device) || len(q.Proof) > 128 {
		return nil, fail("Invalid device evidence.")
	}
	tx, err := a.db.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	if err = setAuditActor(ctx, tx, name); err != nil {
		return nil, err
	}
	if _, err = tx.Exec(ctx, "SELECT pg_advisory_xact_lock_shared(751025)"); err != nil {
		return nil, err
	}
	if role, err = lockedRole(ctx, tx, name); err != nil {
		return nil, err
	}
	var event, state string
	var digest []byte
	err = tx.QueryRow(ctx, `SELECT e.id::text,d.secret,d.incident_state FROM devices d JOIN events e ON e.id=d.event WHERE d.id=$1 AND d.username=$2 AND NOT e.closed AND NOT d.sealed AND d.incident_state IN ('','returning') AND ($3 IN ('Admin','Write') OR EXISTS(SELECT 1 FROM grants_event g WHERE g.event=e.id AND g.username=d.username)) FOR UPDATE OF e,d`, q.Device, name, role).Scan(&event, &digest, &state)
	rotate := idPattern.MatchString(q.Next) && q.Next != q.Proof
	if err != nil || (subtle.ConstantTimeCompare(digest, hash(q.Proof)) != 1 && !(rotate && subtle.ConstantTimeCompare(digest, hash(q.Next)) == 1)) || state == "returning" && !rotate {
		return nil, problem{403, "The device, person or authorization has not been confirmed."}
	}
	if rotate {
		digest = hash(q.Next)
	}
	var expiry time.Time
	if err = tx.QueryRow(ctx, "UPDATE devices SET secret=$2,expires=now()+interval '72 hours' WHERE id=$1 RETURNING expires", q.Device, digest).Scan(&expiry); err != nil {
		return nil, err
	}
	if _, err = tx.Exec(ctx, "SELECT set_config('bonfire.device',$1,true)", q.Device); err != nil {
		return nil, err
	}
	if err = audit(ctx, tx, event, name, "Gerätefreigabe erneuert", q.Device); err != nil {
		return nil, err
	}
	return expiry, tx.Commit(ctx)
}

// lockDevice signs in a prepared device by its bearer token, for lock.
func lockDevice(ctx context.Context, tx pgx.Tx, r *http.Request) (device, error) {
	var d device
	var digest []byte
	id, token, ok := strings.Cut(strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer "), ".")
	if !ok {
		return d, problem{401, "Device authorization is required."}
	}
	// Lock event before any reads of operations, balances or other device seals.
	err := tx.QueryRow(ctx, "SELECT e.id::text FROM events e JOIN devices d ON d.event=e.id WHERE d.id=$1 FOR UPDATE OF e", id).Scan(&d.Event)
	if err != nil {
		return d, problem{403, "Unknown device."}
	}
	err = tx.QueryRow(ctx, "SELECT d.id::text,d.username,u.role,d.block,d.last_seq,d.sealed,e.closed,e.accounts,d.secret,d.donor_access,d.incident_state,d.digital_count FROM devices d JOIN users u ON u.name=d.username JOIN events e ON e.id=d.event WHERE d.id=$1 AND NOT d.online_actor AND u.active AND NOT u.password_change_required AND d.expires>now() AND (u.role IN ('Admin','Write') OR EXISTS(SELECT 1 FROM grants_event g WHERE g.username=u.name AND g.event=e.id))", id).Scan(&d.ID, &d.User, &d.Role, &d.Block, &d.Last, &d.Sealed, &d.Closed, &d.Accounts, &digest, &d.Donor, &d.IncidentState, &d.DigitalCount)
	if err != nil || subtle.ConstantTimeCompare(digest, hash(token)) != 1 {
		return d, problem{403, "The device authorization expired or was revoked."}
	}
	d.Donor = d.Donor && keepsBooks(d.Role)
	if d.IncidentState == "missing" || d.IncidentState == "incomplete" || (d.IncidentState == "returning" && r.URL.Path != "/api/sync") {
		return d, problem{403, "An incident is open for this device. Ask an administrator to confirm its return."}
	}
	_, err = tx.Exec(ctx, "SELECT set_config('bonfire.device',$1,true)", d.ID)
	return d, err
}
