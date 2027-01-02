package main

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"golang.org/x/crypto/bcrypt"
)

func (a *app) registerUsers(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/admin/users", route(a.adminUsers))
	mux.HandleFunc("POST /api/admin/users", route(a.editAdminUser))
	mux.HandleFunc("POST /api/password-change", route(a.changeRequiredPassword))
	mux.HandleFunc("POST /api/admin/session-policy", route(a.changeSessionPolicy))
	mux.HandleFunc("POST /api/admin/second-step", route(a.changeSecondStep))
	mux.HandleFunc("POST /api/admin/receipt-links", route(a.allowReceiptLinks))
}

type accountSummary struct {
	ID, Login, Label, Role  string
	Active, MFA, MustChange bool
	LastLogin               *time.Time
	Version                 int64
	Events                  []string
	Sessions, Passkeys      int
	Until                   string
	// Ready: it has a second step that works here. Due is the last day it can do
	// without one, once its time runs. Chosen: an administrator asks for one.
	Ready  bool
	Due    string
	Chosen bool
}

// General: a cashbook. Whole: the one of a fiscal year, with which an auditor
// has every event of that year. ByYear: such an event.
type accountEvent struct {
	ID, Name, Year         string
	General, Whole, ByYear bool
}

func (a *app) verifyAdminProof(ctx context.Context, tx pgx.Tx, r *http.Request, password, code string) error {
	actor, err := lockSelfAccount(ctx, tx, r)
	if err != nil {
		return err
	}
	return a.verifySelfPassword(ctx, tx, actor, password, code)
}

// requireSession rejects a request without a live session, or without the
// Admin role when admin is set, before it can queue for the installation lock.
// It takes no row locks. Handlers re-validate the caller under the lock.
func requireSession(ctx context.Context, tx pgx.Tx, r *http.Request, admin bool) error {
	role, err := sessionRole(ctx, tx, r)
	if err == nil && admin && role != roleAdmin {
		err = problem{403, "Administrator access is required."}
	}
	return err
}

// requireBookkeeper is requireSession for what Admin and Write accounts share.
func requireBookkeeper(ctx context.Context, tx pgx.Tx, r *http.Request) error {
	role, err := sessionRole(ctx, tx, r)
	if err == nil && !keepsBooks(role) {
		err = problem{403, "Write access is required."}
	}
	return err
}

func sessionRole(ctx context.Context, tx pgx.Tx, r *http.Request) (string, error) {
	c, err := r.Cookie("bonfire_session")
	if err != nil || c.Value == "" {
		return "", problem{401, "Sign in to continue."}
	}
	var role string
	err = tx.QueryRow(ctx, `SELECT u.role FROM sessions s JOIN users u ON u.name=s.username
		WHERE s.token=$1 AND s.expires>clock_timestamp() AND u.active AND NOT u.password_change_required`, hash(c.Value)).Scan(&role)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", problem{401, "Your session has expired."}
	}
	return role, err
}

// basicProof is a Basic caller verified before the lock: the password digest
// the credentials matched and the account revision at that moment. Every
// password, second-factor, status or grant change raises the revision.
type basicProof struct {
	name, digest string
	revision     int64
}

// Account changes take this installation lock before they revoke credentials.
// Check the admitted credentials again before changing fiscal structure, which
// Admin and Write accounts may do.
func fiscalBookkeeper(ctx context.Context, tx pgx.Tx, r *http.Request, proof basicProof) (string, error) {
	if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock(751025)"); err != nil {
		return "", err
	}
	if proof.name != "" {
		return basicActor(ctx, tx, proof, roleAdmin, roleWrite)
	}
	return bookkeeper(ctx, tx, r, true)
}

// basicAdministrator verifies legacy Basic credentials once, before the
// caller opens its transaction, so hashing and the second factor never run
// under the installation lock and a request never holds two pool connections.
// It returns an empty proof for a session caller, which the handler checks
// with requireSession inside its transaction.
func (a *app) basicAdministrator(ctx context.Context, r *http.Request) (basicProof, error) {
	if _, _, basic := r.BasicAuth(); !basic {
		return basicProof{}, nil
	}
	_, role, proof, err := a.authenticateDigest(ctx, a.db, r)
	if err != nil {
		return basicProof{}, err
	}
	if role != roleAdmin {
		return basicProof{}, problem{403, "Administrator access required."}
	}
	return proof, nil
}

// authenticatedAdministrator re-validates the caller under the lock. A Basic
// caller was verified by basicAdministrator; only its account row is checked
// again, because a second code check would fail the replay guard. The account
// must still have the password and revision the credentials were verified
// against, so a password or second-factor change in between voids the proof.
func (a *app) authenticatedAdministrator(ctx context.Context, tx pgx.Tx, r *http.Request, basic basicProof, password, code string) (string, error) {
	if _, _, ok := r.BasicAuth(); ok {
		return basicActor(ctx, tx, basic, roleAdmin)
	}
	name, err := accountManager(ctx, tx, r, true)
	if err != nil {
		return "", err
	}
	return name, a.verifyAdminProof(ctx, tx, r, password, code)
}

// basicActor locks the account a Basic proof was verified for, provided it is
// unchanged since and still holds one of the given roles.
func basicActor(ctx context.Context, tx pgx.Tx, basic basicProof, roles ...string) (string, error) {
	var actor string
	err := tx.QueryRow(ctx, "SELECT name FROM users WHERE name=$1 AND password=$2 AND account_revision=$3 AND active AND role=ANY($4) AND NOT password_change_required FOR UPDATE", basic.name, basic.digest, basic.revision, roles).Scan(&actor)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", problem{401, "Sign-in failed."}
	}
	if err != nil {
		return "", err
	}
	return actor, setAuditActor(ctx, tx, actor)
}

// lockLiveSession locks the caller's session row (FOR SHARE or FOR UPDATE)
// and only then compares its expiry with the current time. A predicate in
// the locking statement itself is not re-evaluated when PostgreSQL waited
// for an unchanged row, so a session that expired during that wait would
// pass. It returns the session's public ID, or ok=false when the session is
// gone or expired.
func lockLiveSession(ctx context.Context, tx pgx.Tx, digest []byte, user, strength string) (publicID string, ok bool, err error) {
	// The user row first, then the session: the order every account path
	// uses, so session and account locks cannot form a cycle.
	if _, err = tx.Exec(ctx, "SELECT 1 FROM users WHERE name=$1 FOR KEY SHARE", user); err != nil {
		return "", false, err
	}
	var expires time.Time
	err = tx.QueryRow(ctx, "SELECT public_id::text,expires FROM sessions WHERE token=$1 AND username=$2 FOR "+strength, digest, user).Scan(&publicID, &expires)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", false, nil
	}
	if err != nil {
		return "", false, err
	}
	err = tx.QueryRow(ctx, "SELECT $1::timestamptz>clock_timestamp()", expires).Scan(&ok)
	return publicID, ok, err
}

func accountManager(ctx context.Context, tx pgx.Tx, r *http.Request, write bool) (string, error) {
	name, role, err := sessionAccount(ctx, tx, r, write)
	if err != nil {
		return "", err
	}
	if role != roleAdmin {
		return "", problem{403, "Administrator access is required to manage users."}
	}
	return name, setAuditActor(ctx, tx, name)
}

// bookkeeper is accountManager for what Admin and Write accounts share.
func bookkeeper(ctx context.Context, tx pgx.Tx, r *http.Request, write bool) (string, error) {
	name, role, err := sessionAccount(ctx, tx, r, write)
	if err != nil {
		return "", err
	}
	if !keepsBooks(role) {
		return "", problem{403, "Write access is required."}
	}
	return name, setAuditActor(ctx, tx, name)
}

// sessionAccount returns the account and role of the caller's live session.
// With write set it locks the account row and holds the session against a
// concurrent revocation until the transaction ends.
func sessionAccount(ctx context.Context, tx pgx.Tx, r *http.Request, write bool) (name, role string, err error) {
	c, err := r.Cookie("bonfire_session")
	if err != nil || c.Value == "" {
		return "", "", problem{401, "Sign in to continue."}
	}
	query := "SELECT u.name,u.role FROM sessions s JOIN users u ON u.name=s.username WHERE s.token=$1 AND s.expires>now() AND u.active AND NOT u.password_change_required"
	if write {
		query += " FOR UPDATE OF u"
	}
	err = tx.QueryRow(ctx, query, hash(c.Value)).Scan(&name, &role)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", "", problem{401, "Your session has expired."}
	}
	if err != nil {
		return "", "", err
	}
	if write {
		_, valid, err := lockLiveSession(ctx, tx, hash(c.Value), name, "SHARE")
		if err != nil {
			return "", "", err
		}
		if !valid {
			return "", "", problem{401, "Session expired."}
		}
	}
	return name, role, nil
}

func (a *app) adminUsers(ctx context.Context, w http.ResponseWriter, r *http.Request) (any, error) {
	tx, err := a.db.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	self, err := accountManager(ctx, tx, r, false)
	if err != nil {
		return nil, err
	}
	rows, err := tx.Query(ctx, `SELECT name,coalesce(login_alias,name),display_name,role,active,otp_secret IS NOT NULL,
		password_change_required,last_login_at,account_revision,
		ARRAY(SELECT event::text FROM grants_event WHERE username=u.name ORDER BY event),
		(SELECT count(*) FROM sessions WHERE username=u.name AND expires>now()),
		(SELECT count(*) FROM passkeys WHERE username=u.name),
		coalesce(u.access_until::text,''),
		otp_secret IS NOT NULL OR EXISTS(SELECT FROM passkeys WHERE username=u.name AND rp_id=$1),coalesce(u.factor_due::text,''),u.factor_chosen
		FROM users u WHERE u.deleted_at IS NULL ORDER BY u.active DESC, lower(coalesce(nullif(display_name,''),login_alias,name)),name`, passkeyAddress())
	if err != nil {
		return nil, err
	}
	users, err := pgx.CollectRows(rows, pgx.RowToStructByPos[accountSummary])
	if err != nil {
		return nil, err
	}
	rows, err = tx.Query(ctx, `SELECT e.id::text,e.name,coalesce(y.name,'Ohne Jahreszuordnung'),e.general_ledger,e.general_ledger AND y.id IS NOT NULL,
		NOT e.general_ledger AND EXISTS(SELECT FROM events l WHERE l.general_ledger AND l.fiscal_year=e.fiscal_year) FROM events e LEFT JOIN fiscal_years y ON y.id=e.fiscal_year ORDER BY y.starts DESC NULLS LAST,e.general_ledger DESC,e.name,e.id`)
	if err != nil {
		return nil, err
	}
	events, err := pgx.CollectRows(rows, pgx.RowToStructByPos[accountEvent])
	if err != nil {
		return nil, err
	}
	policy, err := readSignInPolicy(ctx, tx)
	if err != nil {
		return nil, err
	}
	return map[string]any{"self": self, "users": users, "events": events, "sessionMinutes": policy.Minutes, "secondStep": policy.SecondStep, "receiptLinks": policy.ReceiptLinks}, tx.Commit(ctx)
}

type changeAccount struct {
	Action, ID, Login, Label, Role, Password, Reason string
	CurrentPassword, Code                            string
	// Until ends the access of an account that only reads after this date (YYYY-MM-DD); empty keeps it open.
	Until      string
	MustChange bool
	Version    int64
	Events     []string
}

func accountPassword(value string) ([]byte, error) {
	if len(value) < 14 || len(value) > 72 {
		return nil, fail("The password must be 14 to 72 bytes long.")
	}
	return bcrypt.GenerateFromPassword([]byte(value), 12)
}

func (a *app) editAdminUser(ctx context.Context, w http.ResponseWriter, r *http.Request) (any, error) {
	var q changeAccount
	if err := read(r, &q); err != nil {
		return nil, err
	}
	tx, err := a.db.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	// Also serializes checks for the last active administrator with concurrent edits.
	// The existing access endpoint takes the shared form of this lock.
	if err = requireSession(ctx, tx, r, true); err != nil {
		return nil, err
	}
	if _, err = tx.Exec(ctx, "SELECT pg_advisory_xact_lock(751025)"); err != nil {
		return nil, err
	}
	self, err := accountManager(ctx, tx, r, true)
	if err != nil {
		return nil, err
	}
	q.Login = loginName(q.Login)
	q.Label = strings.TrimSpace(q.Label)
	q.Reason = trimmed(q.Reason)
	if short(q.Reason, 3) || chars(q.Reason) > 320 {
		return nil, fail("Enter a reason between 3 and 320 characters long.")
	}
	creating := q.Action == "create"
	if creating || q.Action == "edit" {
		q.Role = canonicalRole(q.Role)
		if !validLoginName(q.Login) || (creating && reservedLogin(q.Login)) || chars(q.Label) > 160 || !slices.Contains([]string{roleAdmin, roleWrite, roleRead, roleAudit}, q.Role) {
			return nil, fail("Invalid sign-in name, display name or role.")
		}
		q.Until = strings.TrimSpace(q.Until)
		if keepsBooks(q.Role) {
			q.Until = ""
		}
		// An edit may keep an end date that has passed (checked against the
		// stored one below); a new one starts today at the earliest.
		if q.Until != "" && (!date(q.Until) || creating && q.Until < viennaToday()) {
			return nil, fail("The end of access must be a date from today on.")
		}
		slices.Sort(q.Events)
		q.Events = slices.Compact(q.Events)
		for _, id := range q.Events {
			if !idPattern.MatchString(id) {
				return nil, fail("Invalid workspace.")
			}
		}
		if creating {
			q.ID = q.Login
		}
		// NULL: the name is free; true: a deleted account still holds it.
		var deleted *bool
		if err = tx.QueryRow(ctx, `SELECT bool_or(deleted_at IS NOT NULL) FROM users WHERE (name=$1 OR coalesce(login_alias,name)=$1) AND (name<>$2 OR $3)`, q.Login, q.ID, creating).Scan(&deleted); err != nil {
			return nil, err
		}
		if deleted != nil && *deleted {
			return nil, problem{409, "This sign-in name belonged to a deleted account and cannot be used again."}
		}
		if deleted != nil {
			return nil, problem{409, "This sign-in name is already in use."}
		}
	}
	if q.Action == "delete" && q.ID == self {
		return nil, fail("You cannot delete your own account.")
	}
	var oldRole, oldLogin string
	var active bool
	var current int64
	if !creating {
		err = tx.QueryRow(ctx, "SELECT role,active,coalesce(login_alias,name),account_revision FROM users WHERE name=$1 AND deleted_at IS NULL FOR UPDATE", q.ID).Scan(&oldRole, &active, &oldLogin, &current)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, problem{404, "Unknown user."}
		}
		if err != nil {
			return nil, err
		}
		if q.Action == "edit" && q.Login != oldLogin && reservedLogin(q.Login) {
			return nil, fail("Invalid sign-in name, display name or role.")
		}
		if current != q.Version {
			return nil, problem{409, "This account has changed. Refresh the list."}
		}
		if active && oldRole == roleAdmin && (q.Action == "disable" || q.Action == "delete" || (q.Action == "edit" && q.Role != roleAdmin)) {
			var remaining bool
			if err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM users WHERE active AND role='Admin' AND name<>$1)", q.ID).Scan(&remaining); err != nil {
				return nil, err
			}
			if !remaining {
				return nil, fail("At least one administrator account must remain active.")
			}
		}
	}
	if q.Action != "sessions" {
		if err = a.verifyAdminProof(ctx, tx, r, q.CurrentPassword, q.Code); err != nil {
			return nil, err
		}
	}
	action := ""
	// Session revocation needs no re-proof, so it leaves passkeys in place.
	revoke, dropPasskeys := false, false
	switch q.Action {
	case "create", "edit":
		if creating {
			digest, err := accountPassword(q.Password)
			if err != nil {
				return nil, err
			}
			_, err = tx.Exec(ctx, `INSERT INTO users(name,display_name,password,role,password_change_required,access_until) VALUES($1,$2,$3,$4,$5,nullif($6,'')::date)`, q.ID, q.Label, string(digest), q.Role, q.MustChange, q.Until)
			if err != nil {
				var violation *pgconn.PgError
				if errors.As(err, &violation) && violation.Code == "23505" {
					return nil, problem{409, "This sign-in name is already in use."}
				}
				return nil, err
			}
			action = "Benutzer angelegt · Rolle " + q.Role
			if q.Until != "" {
				action += " · Zugriff bis " + q.Until
			}
		} else {
			var oldUntil string
			if err = tx.QueryRow(ctx, `SELECT coalesce(access_until::text,'') FROM users WHERE name=$1 FOR UPDATE`, q.ID).Scan(&oldUntil); err != nil {
				return nil, err
			}
			if q.Until != "" && q.Until != oldUntil && q.Until < viennaToday() {
				return nil, fail("The end of access must be a date from today on.")
			}
			if _, err = tx.Exec(ctx, `UPDATE users SET display_name=$2,login_alias=nullif($3,name),role=$4,access_until=nullif($5,'')::date WHERE name=$1`, q.ID, q.Label, q.Login, q.Role, q.Until); err != nil {
				return nil, err
			}
			action = "Kontodaten bearbeitet"
			if oldUntil != q.Until {
				action += " · Zugriff bis " + map[bool]string{true: "unbefristet", false: q.Until}[q.Until == ""]
			}
			if oldRole != q.Role {
				action += " · Rolle " + oldRole + " → " + q.Role
			}
			if oldLogin != q.Login {
				action += " · Anmeldename geändert"
			}
			revoke = oldRole != q.Role || oldLogin != q.Login
		}
		changes, err := replaceAccountGrants(ctx, tx, q.ID, q.Events)
		if err != nil {
			return nil, err
		}
		action += changes
		revoke = revoke || (!creating && changes != "")
	case "password":
		digest, err := accountPassword(q.Password)
		if err != nil {
			return nil, err
		}
		if _, err = tx.Exec(ctx, "UPDATE users SET password=$2,password_change_required=$3 WHERE name=$1", q.ID, string(digest), q.MustChange); err != nil {
			return nil, err
		}
		action = resetAction
		if q.MustChange {
			action += mustChangePart
		}
		revoke, dropPasskeys = true, true
	case "mfa":
		if _, err = removeSecondFactor(ctx, tx, q.ID); err != nil {
			return nil, err
		}
		action = factorResetAction
		revoke, dropPasskeys = true, true
	case "disable", "enable":
		next := q.Action == "enable"
		if active == next {
			return nil, fail("The account already has this status.")
		}
		// An account past its end of access would be disabled again at once.
		var expired bool
		if err = tx.QueryRow(ctx, `SELECT coalesce(access_until::text<$2,false) FROM users WHERE name=$1`, q.ID, viennaToday()).Scan(&expired); err != nil {
			return nil, err
		}
		if next && expired {
			return nil, fail("The access of this account ended. Clear or extend its end date first.")
		}
		if _, err = tx.Exec(ctx, "UPDATE users SET active=$2 WHERE name=$1", q.ID, next); err != nil {
			return nil, err
		}
		action = "Benutzer gesperrt"
		if next {
			action = "Benutzer wieder aktiviert"
		}
		revoke, dropPasskeys = true, !next
	case "delete":
		// The row stays, because bookings, reviews and log entries refer to
		// it. Everything that let the account sign in goes for good.
		if _, err = tx.Exec(ctx, `UPDATE users SET active=false,deleted_at=now(),password='',otp_secret=NULL,otp_last=-1,
			password_change_required=false,factor_chosen=false WHERE name=$1`, q.ID); err != nil {
			return nil, err
		}
		for _, sql := range []string{"DELETE FROM recovery_codes WHERE username=$1", "DELETE FROM sign_ins WHERE username=$1"} {
			if _, err = tx.Exec(ctx, sql, q.ID); err != nil {
				return nil, err
			}
		}
		changes, err := replaceAccountGrants(ctx, tx, q.ID, nil)
		if err != nil {
			return nil, err
		}
		action = "Benutzer gelöscht" + changes
		revoke, dropPasskeys = true, true
	case "factor-time":
		f, err := readFactors(ctx, tx, q.ID)
		if err != nil {
			return nil, err
		}
		if !f.Required || f.ready() || f.Due == "" {
			return nil, fail("This account needs no more time for a second step.")
		}
		action = "Zeit für den zweiten Schritt verlängert"
	case "sessions":
		action = "Sitzungen widerrufen"
		revoke = true
	default:
		return nil, fail("Unknown account action.")
	}
	if !creating {
		// Whoever gets access anew has the whole time for a second step again, except
		// where only the sessions end: that takes no password.
		again := q.Action == "factor-time" || revoke && q.Action != "sessions"
		if _, err = tx.Exec(ctx, "UPDATE users SET account_revision=account_revision+1,factor_due=CASE WHEN $2 THEN NULL ELSE factor_due END WHERE name=$1", q.ID, again); err != nil {
			return nil, err
		}
	}
	if revoke {
		if err = revokeAccountAccess(ctx, tx, q.ID); err != nil {
			return nil, err
		}
		action += revokedPart
	}
	if dropPasskeys {
		part, err := removePasskeys(ctx, tx, q.ID)
		if err != nil {
			return nil, err
		}
		action += part
	}
	if err = auditDecision(ctx, tx, "", self, action, q.ID, q.Reason); err != nil {
		return nil, err
	}
	return map[string]bool{"signedOut": revoke && self == q.ID}, tx.Commit(ctx)
}

func replaceAccountGrants(ctx context.Context, tx pgx.Tx, user string, desired []string) (string, error) {
	rows, err := tx.Query(ctx, "SELECT event::text FROM grants_event WHERE username=$1 ORDER BY event", user)
	if err != nil {
		return "", err
	}
	old, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return "", err
	}
	if slices.Equal(old, desired) {
		return "", nil
	}
	added, removed := []string{}, []string{}
	for _, id := range desired {
		if !slices.Contains(old, id) {
			result, err := tx.Exec(ctx, "INSERT INTO grants_event(username,event) SELECT $1,id FROM events WHERE id=$2", user, id)
			if err != nil {
				return "", err
			}
			if result.RowsAffected() != 1 {
				return "", fail("Unknown workspace.")
			}
			added = append(added, id)
		}
	}
	for _, id := range old {
		if !slices.Contains(desired, id) {
			if _, err := tx.Exec(ctx, "DELETE FROM grants_event WHERE username=$1 AND event=$2", user, id); err != nil {
				return "", err
			}
			removed = append(removed, id)
		}
	}
	return fmt.Sprintf(" · Freigaben hinzugefügt %v, entzogen %v", added, removed), nil
}

// What the audit log adds to a reset, and how it names the one of a second factor.
const (
	mustChangePart    = " · Wechsel bei nächster Anmeldung"
	revokedPart       = " · Zugänge widerrufen"
	factorResetAction = "Zweiter Faktor und Recoverycodes zurückgesetzt"
)

// removeSecondFactor says whether the account had one.
func removeSecondFactor(ctx context.Context, tx pgx.Tx, user string) (bool, error) {
	tag, err := tx.Exec(ctx, "UPDATE users SET otp_secret=NULL,otp_last=-1 WHERE name=$1 AND otp_secret IS NOT NULL", user)
	if err != nil {
		return false, err
	}
	_, err = tx.Exec(ctx, "DELETE FROM recovery_codes WHERE username=$1", user)
	return tag.RowsAffected() > 0, err
}

// removePasskeys returns what the audit log says about it: nothing where there
// were none. Administrative recovery removes standing passkeys, or a holder of
// a registered one keeps access after the reset. A passkey login already in
// progress cannot finish afterwards: finishPasskeyLogin locks the account row,
// requires passkey_revision_at (stamped by the account_revision update of the
// same transaction) to predate its challenge, and re-reads the credential
// under that lock.
func removePasskeys(ctx context.Context, tx pgx.Tx, user string) (string, error) {
	tag, err := tx.Exec(ctx, "DELETE FROM passkeys WHERE username=$1", user)
	if err != nil || tag.RowsAffected() == 0 {
		return "", err
	}
	return " · Passkeys entfernt", nil
}

func revokeAccountAccess(ctx context.Context, tx pgx.Tx, user string) error {
	for _, sql := range []string{
		"DELETE FROM sessions WHERE username=$1",
		"DELETE FROM login_challenges WHERE username=$1",
		"DELETE FROM password_changes WHERE username=$1",
		"UPDATE devices SET expires=least(now(),expires) WHERE username=$1 AND NOT online_actor",
	} {
		if _, err := tx.Exec(ctx, sql, user); err != nil {
			return err
		}
	}
	return nil
}

func (a *app) changeRequiredPassword(ctx context.Context, w http.ResponseWriter, r *http.Request) (any, error) {
	var q struct{ Ticket, Password string }
	if err := read(r, &q); err != nil {
		return nil, err
	}
	tx, err := a.db.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	var id, old string
	err = tx.QueryRow(ctx, `SELECT u.name,u.password FROM password_changes c JOIN users u ON u.name=c.username WHERE c.token=$1 AND c.expires>now() AND u.active AND u.password_change_required FOR UPDATE OF u`, hash(q.Ticket)).Scan(&id, &old)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, problem{410, "The password change request expired. Sign in again."}
	}
	if err != nil {
		return nil, err
	}
	consumed, err := tx.Exec(ctx, "DELETE FROM password_changes WHERE token=$1 AND expires>clock_timestamp()", hash(q.Ticket))
	if err != nil {
		return nil, err
	}
	if consumed.RowsAffected() != 1 {
		return nil, problem{410, "The password change request expired. Sign in again."}
	}
	if initial, _ := comparableDigest(old, time.Now()); bcrypt.CompareHashAndPassword(initial, []byte(q.Password)) == nil {
		return nil, fail("Choose a password different from the initial password.")
	}
	digest, err := accountPassword(q.Password)
	if err != nil {
		return nil, err
	}
	if err = setAuditActor(ctx, tx, id); err != nil {
		return nil, err
	}
	if err = revokeAccountAccess(ctx, tx, id); err != nil {
		return nil, err
	}
	if _, err = tx.Exec(ctx, "UPDATE users SET password=$2,password_change_required=false,account_revision=account_revision+1 WHERE name=$1", id, string(digest)); err != nil {
		return nil, err
	}
	if _, err = tx.Exec(ctx, "INSERT INTO audit(username,action,subject) VALUES($1,'Startpasswort geändert',$1)", id); err != nil {
		return nil, err
	}
	return true, tx.Commit(ctx)
}

// viennaZone never falls back to UTC: the binary carries its own time zone
// database (time/tzdata in main.go).
func viennaZone() *time.Location {
	zone, err := time.LoadLocation("Europe/Vienna")
	if err != nil {
		panic(err)
	}
	return zone
}

// viennaToday is the brigade's calendar day, as the database's Vienna dates read.
func viennaToday() string {
	return time.Now().In(viennaZone()).Format(time.DateOnly)
}
