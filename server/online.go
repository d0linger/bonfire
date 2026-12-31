package main

import (
	"context"
	"errors"
	"net/http"

	"github.com/jackc/pgx/v5"
)

func offlineEnabled() bool { return false }

// The server actor preserves the author and numbering of online transactions.
// Its identifier is public. Only a live account session authorizes a request.
func lockOnline(ctx context.Context, tx pgx.Tx, r *http.Request) (device, error) {
	eventID := r.Header.Get("X-Bonfire-Event")
	if r.URL.Path == "/api/online" {
		eventID = r.URL.Query().Get("event")
	}
	return lockOnlineEvent(ctx, tx, r, eventID)
}

// lockOnlineEvent holds the workspace for a write or for a check that waits for
// one. The installation lock always comes first, whoever calls: giving an
// account access holds that lock and the account while it waits for the
// workspace, and this one waits for the account. A caller that already has the
// lock, shared or exclusive, gets it again at once.
func lockOnlineEvent(ctx context.Context, tx pgx.Tx, r *http.Request, eventID string) (device, error) {
	if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock_shared(751025)"); err != nil {
		return device{}, err
	}
	return onlineWorkspace(ctx, tx, r, eventID, false)
}

// ensureOnlineDevice commits the caller's online device before a Repeatable
// Read snapshot begins. An existing device is only read, not locked.
func (a *app) ensureOnlineDevice(ctx context.Context, r *http.Request, eventID string) error {
	tx, err := a.db.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if _, err = onlineWorkspace(ctx, tx, r, eventID, true); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func workspaceAccess(ctx context.Context, tx pgx.Tx, r *http.Request, eventID string, snapshot bool) (device, error) {
	var d device
	cookie, err := r.Cookie("bonfire_session")
	if err != nil || cookie.Value == "" {
		return d, problem{401, "Sign in again."}
	}
	// clock_timestamp: a session that has expired by now is refused. A write
	// rechecks it after the event lock below.
	err = tx.QueryRow(ctx, `SELECT u.name,u.role FROM sessions s JOIN users u ON u.name=s.username
 WHERE s.token=$1 AND s.expires>clock_timestamp() AND u.active AND NOT u.password_change_required`, hash(cookie.Value)).Scan(&d.User, &d.Role)
	if errors.Is(err, pgx.ErrNoRows) {
		return d, problem{401, "Sign in again."}
	}
	if err != nil {
		return d, err
	}
	if err = setAuditActor(ctx, tx, d.User); err != nil {
		return d, err
	}
	d.Event = eventID
	if !idPattern.MatchString(d.Event) {
		return d, fail("Select a workspace.")
	}
	query := `SELECT e.closed,e.accounts FROM events e WHERE e.id=$1
 AND ($2 IN ('Admin','Write') OR EXISTS(SELECT 1 FROM grants_event g WHERE g.event=e.id AND g.username=$3))`
	if !snapshot {
		query += " FOR UPDATE"
	}
	err = tx.QueryRow(ctx, query, d.Event, d.Role, d.User).Scan(&d.Closed, &d.Accounts)
	if errors.Is(err, pgx.ErrNoRows) {
		return d, problem{403, "You have no access to this workspace."}
	}
	if err != nil {
		return d, err
	}
	if !snapshot {
		// The event lock may have waited. The session must still be valid
		// when the write is accepted, and FOR SHARE keeps a revocation from
		// committing until this transaction ends.
		_, valid, err := lockLiveSession(ctx, tx, hash(cookie.Value), d.User, "SHARE")
		if err != nil {
			return d, err
		}
		if !valid {
			return d, problem{401, "Sign in again."}
		}
	}
	d.Online = true
	d.Donor = r.Header.Get("X-Bonfire-Donor") == "true"
	if d.Donor && !keepsBooks(d.Role) {
		return d, problem{403, "Write access is required for reporting data."}
	}
	return d, nil
}

func onlineWorkspace(ctx context.Context, tx pgx.Tx, r *http.Request, eventID string, snapshot bool) (device, error) {
	d, err := workspaceAccess(ctx, tx, r, eventID, snapshot)
	if err != nil {
		return d, err
	}
	err = tx.QueryRow(ctx, `SELECT id::text,block,last_seq,digital_count FROM devices
 WHERE event=$1 AND username=$2 AND online_actor`, d.Event, d.User).Scan(&d.ID, &d.Block, &d.Last, &d.DigitalCount)
	if errors.Is(err, pgx.ErrNoRows) {
		if snapshot {
			// Creating the device: take the shared installation lock first,
			// as every writer does, so a concurrent grant revocation has
			// either committed before the access check runs or waits for it.
			if _, err = tx.Exec(ctx, "SELECT pg_advisory_xact_lock_shared(751025)"); err != nil {
				return d, err
			}
			return onlineWorkspace(ctx, tx, r, eventID, false)
		}
		// The event lock serializes creation across tabs and concurrent requests.
		err = tx.QueryRow(ctx, `INSERT INTO devices(id,username,event,name,secret,expires,online_actor)
 VALUES($1,$2,$3,$2,''::bytea,now(),true) RETURNING id::text,block,last_seq,digital_count`, uuid(), d.User, d.Event).Scan(&d.ID, &d.Block, &d.Last, &d.DigitalCount)
	}
	if err != nil {
		return d, err
	}
	_, err = tx.Exec(ctx, "SELECT set_config('bonfire.device',$1,true)", d.ID)
	return d, err
}

func onlineDetails(ctx context.Context, tx pgx.Tx, d device, out map[string]any) error {
	var e event
	err := tx.QueryRow(ctx, `SELECT id::text,name,starts::text,ends::text,closed,accounts,general_ledger,coalesce(fiscal_year::text,'')
 FROM events WHERE id=$1`, d.Event).Scan(&e.ID, &e.Name, &e.Starts, &e.Ends, &e.Closed, &e.Accounts, &e.General, &e.Year)
	if err != nil {
		return err
	}
	next, err := nextOnlineNumber(ctx, tx, d)
	if err != nil {
		return err
	}
	out["event"], out["user"], out["role"] = e, d.User, d.Role
	var yearClosed bool
	if err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT FROM fiscal_years WHERE id=nullif($1,'')::uuid AND closed)", e.Year).Scan(&yearClosed); err != nil {
		return err
	}
	out["yearClosed"] = yearClosed
	// The days whose entries stay as they are (protectedPeriod).
	rows, err := tx.Query(ctx, `SELECT p.starts::text AS "Starts",p.ends::text AS "Ends" FROM `+approvedPeriods+` ORDER BY p.starts`, d.Event)
	if err != nil {
		return err
	}
	if out["approved"], err = pgx.CollectRows(rows, pgx.RowToMap); err != nil {
		return err
	}
	out["device"], out["donorAccess"] = d.ID, d.Donor
	out["nextNumber"], out["first"] = next, d.Block*1000
	out["limit"], out["paperLimit"] = d.Block*1000+d.DigitalCount-1, d.Block*1000+999
	return nil
}

func nextOnlineNumber(ctx context.Context, tx pgx.Tx, d device) (int64, error) {
	var next int64
	err := tx.QueryRow(ctx, "SELECT greatest(coalesce(max(number)+1,$2::bigint),(SELECT online_number_floor FROM devices WHERE id=$1)) FROM originals WHERE device=$1", d.ID, d.Block*1000).Scan(&next)
	return next, err
}

const retiredWorker = `self.addEventListener("install", event => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", event => event.waitUntil((async () => {
  for (const key of await caches.keys()) if (key.startsWith("bonfire-")) await caches.delete(key);
  await self.clients.claim();
})()));`

func (a *app) registerCapture(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/mode", route(func(context.Context, http.ResponseWriter, *http.Request) (any, error) {
		return map[string]bool{"offline": offlineEnabled()}, nil
	}))
	mux.HandleFunc("POST /api/online", packed(route(a.syncEvent)))
	if offlineEnabled() {
		a.registerOfflineCapture(mux)
		return
	}
	mux.HandleFunc("GET /sw.js", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/javascript")
		w.Header().Set("Cache-Control", "no-store")
		if _, err := w.Write([]byte(retiredWorker)); err != nil {
			failedRequests.Add(1)
		}
	})
}
