package main

import (
	"context"
	"crypto/hmac"
	"crypto/sha1" // #nosec G505 -- RFC 6238 HMAC-SHA1 for existing authenticator enrollments.
	"crypto/subtle"
	"encoding/base32"
	"encoding/binary"
	"errors"
	"fmt"
	"log"
	"net/http"
	"net/mail"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

func otpMatch(secret, code string, at time.Time) (int64, bool) {
	key, err := base32.StdEncoding.WithPadding(base32.NoPadding).DecodeString(secret)
	if err != nil || len(key) < 20 || len(code) != 6 {
		return 0, false
	}
	for step := at.Unix()/30 - 1; step <= at.Unix()/30+1; step++ {
		if step < 0 {
			continue
		}
		var msg [8]byte
		binary.BigEndian.PutUint64(msg[:], uint64(step))
		h := hmac.New(sha1.New, key)
		h.Write(msg[:])
		b := h.Sum(nil)
		off := b[len(b)-1] & 15
		n := binary.BigEndian.Uint32(b[off:off+4]) & 0x7fffffff
		if subtle.ConstantTimeCompare([]byte(fmt.Sprintf("%06d", n%1000000)), []byte(code)) == 1 {
			return step, true
		}
	}
	return 0, false
}
func (a *app) logout(ctx context.Context, w http.ResponseWriter, r *http.Request) (any, error) {
	if c, err := r.Cookie("bonfire_session"); err == nil {
		_, err = a.db.Exec(ctx, `WITH actor AS MATERIALIZED (
			SELECT token,set_config('bonfire.actor',username,true) AS name FROM sessions WHERE token=$1
		), ended AS (
			DELETE FROM sessions s USING actor WHERE s.token=actor.token AND s.username=actor.name RETURNING s.username
		)
			INSERT INTO audit(username,action,subject) SELECT username,'Abmeldung','Sitzung' FROM ended`, hash(c.Value))
		if err != nil {
			return nil, err
		}
	}
	writeSessionCookie(w, r, "", -1)
	return true, nil
}
func loginName(value string) string {
	value = strings.TrimSpace(value)
	if strings.Contains(value, "@") {
		return strings.ToLower(value)
	}
	return value
}

// Operational audit identities and "leitung", the name every first account
// had before it could be chosen and which the audit log stores as it is,
// cannot be taken by a new or renamed sign-in, so audit rows stay attributable.
var reservedLogins = map[string]bool{"system": true, "operator": true, "leitung": true}

// bootstrapLogin names the account a first start creates:
// BONFIRE_ADMIN_USERNAME, or "admin" when that is empty. It refuses an
// operational identity, an object-shaped name and a colon, at which a Basic
// sign-in would end the name. The audit log refers to the account like to any
// other, by its technical identifier; only "leitung" appears there by name.
func bootstrapLogin(configured string) (string, error) {
	name := loginName(configured)
	if name == "" {
		return "admin", nil
	}
	lower := strings.ToLower(name)
	if !validLoginName(name) || strings.Contains(name, ":") || lower == "system" || lower == "operator" || objectShapedLogin.MatchString(name) {
		return "", errors.New("BONFIRE_ADMIN_USERNAME is not a valid sign-in name.")
	}
	return name, nil
}

// reservedLogin also refuses new logins shaped like object references (only
// digits, such as a decision ID, or a UUID, such as a workspace), so an
// audit subject can never be mistaken for an account by its spelling.
func reservedLogin(name string) bool {
	// Basic credentials end the name at the first colon, so a new name with one
	// could not sign in there with its password. Existing names keep working.
	return reservedLogins[strings.ToLower(name)] || objectShapedLogin.MatchString(name) || strings.Contains(name, ":")
}

var objectShapedLogin = regexp.MustCompile(`^([0-9]+|(?i)[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$`)

func validLoginName(name string) bool {
	if !strings.Contains(name, "@") {
		return key.MatchString(name)
	}
	address, err := mail.ParseAddress(name)
	return len(name) <= 254 && !strings.Contains(name, ":") && err == nil && address.Address == name
}

var factorRequired = problem{401, "A second factor is required."}

func (a *app) login(ctx context.Context, w http.ResponseWriter, r *http.Request) (any, error) {
	// Bind the entire password/MFA exchange to the version checked before verification.
	// A concurrent reset or session revocation cannot mint a fresh session afterwards.
	tx, release, err := a.beginSignInTx(ctx)
	if err != nil {
		return nil, err
	}
	defer release()
	var candidate, alias string
	var revision int64
	token, completing := strings.CutPrefix(r.Header.Get("Authorization"), "Bonfire-Challenge ")
	identifier, _, _ := r.BasicAuth()
	var lookup pgx.Row
	if completing {
		lookup = tx.QueryRow(ctx, "SELECT u.name,u.account_revision,coalesce(u.login_alias,u.name) FROM users u JOIN login_challenges c ON c.username=u.name WHERE c.token=$1", hash(token))
	} else {
		lookup = tx.QueryRow(ctx, "SELECT name,account_revision,coalesce(login_alias,name) FROM users WHERE coalesce(login_alias,name)=$1", loginName(identifier))
	}
	if err := lookup.Scan(&candidate, &revision, &alias); err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return nil, err
	}
	if completing {
		_, _, err = a.completeLogin(ctx, tx, token, r.Header.Get("X-Bonfire-OTP"))
	} else {
		_, _, err = a.authenticate(ctx, tx, r)
	}
	pendingFactor := errors.Is(err, factorRequired) && r.Header.Get("X-Bonfire-Login") == "staged"
	if err != nil && !pendingFactor {
		var p problem
		// Requests refused by the syntax check never reach the limiter, so
		// they leave no audit row either. Only budgeted attempts are recorded.
		name, pw, basic := r.BasicAuth()
		prechecked := basic && (!validLoginName(loginName(name)) || len(pw) > 72)
		if errors.As(err, &p) && p.code == 401 && !errors.Is(err, factorRequired) && !prechecked {
			if logErr := logDeniedLogin(ctx, tx, r); logErr != nil {
				return nil, logErr
			}
			if commitErr := tx.Commit(ctx); commitErr != nil {
				return nil, commitErr
			}
		}
		return nil, err
	}
	var role string
	var change bool
	err = tx.QueryRow(ctx, "SELECT role,password_change_required FROM users WHERE name=$1 AND account_revision=$2 AND active FOR UPDATE", candidate, revision).Scan(&role, &change)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, problem{401, "Your access has changed. Sign in again."}
	}
	if err != nil {
		return nil, err
	}
	if pendingFactor {
		token = secret()
		if _, err = tx.Exec(ctx, "DELETE FROM login_challenges WHERE expires<=now()"); err != nil {
			return nil, err
		}
		_, err = tx.Exec(ctx, "INSERT INTO login_challenges(token,username) VALUES ($1,$2)", hash(token), candidate)
		if err != nil {
			return nil, err
		}
		return map[string]string{"challenge": token}, tx.Commit(ctx)
	}
	if completing {
		// Clear the identifier key that authenticate charged in the first step.
		pair, source, accountKey := loginIdentities(loginSource(r), alias)
		if _, err := a.loginLimits.Exec(ctx, "SELECT clear_login_attempt(date_trunc('minute',clock_timestamp()),$1,$2,$3)", pair, source, accountKey); err != nil {
			return nil, err
		}
	}
	if change {
		token = secret()
		if _, err = tx.Exec(ctx, "DELETE FROM password_changes WHERE expires<=now()"); err != nil {
			return nil, err
		}
		_, err = tx.Exec(ctx, "INSERT INTO password_changes(token,username) VALUES ($1,$2)", hash(token), candidate)
		if err != nil {
			return nil, err
		}
		return map[string]string{"passwordChange": token}, tx.Commit(ctx)
	}
	token, age, err := createAccountSession(ctx, tx, r, candidate)
	if err != nil {
		return nil, err
	}
	if err = tx.Commit(ctx); err != nil {
		return nil, err
	}
	setAccountSessionCookie(w, r, token, age)
	return role, nil
}

func (a *app) completeLogin(ctx context.Context, tx pgx.Tx, token, code string) (string, string, error) {
	expired := problem{410, "Your session has expired. Sign in again."}
	var name, role, otpSecret string
	err := tx.QueryRow(ctx, `SELECT u.name,u.role,u.otp_secret FROM login_challenges c JOIN users u ON c.username=u.name
		WHERE c.token=$1 AND c.expires>now() AND c.remaining>0 AND u.active AND u.otp_secret IS NOT NULL
		FOR UPDATE OF u`, hash(token)).Scan(&name, &role, &otpSecret)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", "", expired
	}
	if err != nil {
		return "", "", err
	}
	tag, err := tx.Exec(ctx, "UPDATE login_challenges SET remaining=remaining-1 WHERE token=$1 AND expires>clock_timestamp() AND remaining>0", hash(token))
	if err != nil {
		return "", "", err
	}
	if tag.RowsAffected() != 1 {
		return "", "", expired
	}
	if err = setAuditActor(ctx, tx, name); err != nil {
		return "", "", err
	}
	if err = a.verifyCode(ctx, tx, name, otpSecret, code); err != nil {
		return "", "", err
	}
	if _, err = tx.Exec(ctx, "DELETE FROM login_challenges WHERE token=$1", hash(token)); err != nil {
		return "", "", err
	}
	return name, role, nil
}

// Older clients receive the recovery list directly. Both entry points use
// the same server-issued setup and require a fresh password before enrollment.
func (a *app) mfa(ctx context.Context, w http.ResponseWriter, r *http.Request) (any, error) {
	var q struct{ Secret, Code, Password string }
	if err := read(r, &q); err != nil {
		return nil, err
	}
	tx, release, err := a.beginSignInTx(ctx)
	if err != nil {
		return nil, err
	}
	defer release()
	var u selfAccount
	if basicName, basicPassword, ok := r.BasicAuth(); ok {
		name, _, authErr := a.authenticate(ctx, tx, r)
		if authErr != nil {
			// A refused password is recorded as on /api/login; requests the
			// syntax check refuses never reach the limiter and leave no row.
			var p problem
			prechecked := !validLoginName(loginName(basicName)) || len(basicPassword) > 72
			if errors.As(authErr, &p) && p.code == 401 && !errors.Is(authErr, factorRequired) && !prechecked {
				if logErr := logDeniedLogin(ctx, tx, r); logErr != nil {
					return nil, logErr
				}
				if commitErr := tx.Commit(ctx); commitErr != nil {
					return nil, commitErr
				}
			}
			return nil, authErr
		}
		err = tx.QueryRow(ctx, `SELECT name,coalesce(login_alias,name),password,otp_secret,account_revision
			FROM users WHERE name=$1`, name).Scan(&u.ID, &u.Login, &u.Password, &u.OTP, &u.Revision)
		if err != nil {
			return nil, err
		}
		u.SessionID = "basic"
	} else {
		u, err = lockSelfAccount(ctx, tx, r)
		if err != nil {
			return nil, err
		}
		if q.Secret == "" {
			if err = a.verifySelfPassword(ctx, tx, u, q.Password, ""); err != nil {
				return nil, err
			}
		}
	}
	if q.Secret == "" {
		setup, err := a.beginAuthenticator(ctx, tx, u)
		if err != nil {
			return nil, err
		}
		return setup, tx.Commit(ctx)
	}
	codes, err := a.confirmAuthenticator(ctx, tx, u, q.Code, q.Secret)
	if err != nil {
		return nil, err
	}
	return codes, tx.Commit(ctx)
}
func (a *app) factor(ctx context.Context, tx pgx.Tx, name, code string) error {
	var secret *string
	if err := tx.QueryRow(ctx, "SELECT otp_secret FROM users WHERE name=$1", name).Scan(&secret); err != nil {
		return err
	}
	if secret == nil {
		return nil
	}
	if code == "" {
		return factorRequired
	}
	return a.verifyCode(ctx, tx, name, *secret, code)
}

// otpBudgetKey names the failure count of one second factor: the account
// and the factor's stored value. A new or reset factor therefore starts with
// a fresh count, and a lock never outlives the factor it protected.
func otpBudgetKey(name, storedFactor string) []byte {
	return hash("otp|" + name + "|" + storedFactor)
}

// legacyAuditActions are the action names that earlier releases wrote as
// "<action> <free text>" (access changes and manage's generic audit line).
var legacyAuditActions = []string{"grant ", "revoke ", "reopen ", "reprint ", "Arbeitsbereich wieder geöffnet ",
	"Geschäftsjahr wieder geöffnet ", "Kontozuordnung aktiviert ", "Kontozuordnung deaktiviert "}

// legacyAuditAction keeps the action of such a row and drops its free text.
func legacyAuditAction(action string) string {
	for _, prefix := range legacyAuditActions {
		if strings.HasPrefix(action, prefix) {
			return strings.TrimSpace(prefix)
		}
	}
	return action
}

type factorExecutor interface {
	Exec(context.Context, string, ...any) (pgconn.CommandTag, error)
}

// verifyCode checks a code under the account's second-factor failure budget.
// The budget lives in the limiter pool, so it survives the caller's rollback.
// A per-account lock held until the caller's transaction ends serializes the
// budget check, the code check and the failure record, so parallel guesses
// cannot all pass the check before the first failure is counted. It does not
// rely on the caller's row locks.
func (a *app) verifyCode(ctx context.Context, tx pgx.Tx, name, secret, code string) error {
	if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock(751044, hashtext('otp|'||$1))", name); err != nil {
		return err
	}
	key := otpBudgetKey(name, secret)
	var allowed bool
	if err := a.loginLimits.QueryRow(ctx, "SELECT otp_attempt_allowed($1)", key).Scan(&allowed); err != nil {
		return err
	}
	if !allowed {
		return problem{429, "Too many second-factor attempts. Try again later."}
	}
	err := a.checkCode(ctx, tx, name, secret, code)
	var p problem
	if errors.As(err, &p) && p.code == 401 {
		var locked *time.Time
		// One statement records the failure and, on a lock, its audit receipt.
		if e := a.loginLimits.QueryRow(ctx, "SELECT record_otp_failure($1,$2)", key, name).Scan(&locked); e != nil {
			return e
		}
		if locked != nil {
			log.Printf("Second factor locked until %s after repeated failures", locked.UTC().Format(time.RFC3339))
		}
		return err
	}
	if err == nil {
		_, err = a.loginLimits.Exec(ctx, "SELECT clear_otp_failures($1)", key)
	}
	return err
}

func (a *app) checkCode(ctx context.Context, db factorExecutor, name, secret, code string) error {
	secret, err := a.totp.open(name, "active", secret)
	if err != nil {
		return err
	}
	if step, ok := otpMatch(secret, code, time.Now()); ok {
		tag, err := db.Exec(ctx, "UPDATE users SET otp_last=$1 WHERE name=$2 AND otp_last<$1", step, name)
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 1 {
			return nil
		}
	}
	tag, err := db.Exec(ctx, "DELETE FROM recovery_codes WHERE username=$1 AND digest=$2", name, hash(code))
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 1 {
		return nil
	}
	return problem{401, "The code is invalid or has already been used."}
}
func (a *app) manage(ctx context.Context, w http.ResponseWriter, r *http.Request) (any, error) {
	r.Body = http.MaxBytesReader(w, r.Body, 64<<10)
	var q struct {
		Action, Target, Reason, Start, End, Year string
		After                                    string
		CopyKinds                                []string
		Accounts                                 bool
		Stamp                                    string
		AccountMap                               map[string]string
		Documented                               []string
	}
	if err := read(r, &q); err != nil {
		return nil, err
	}
	var options pgx.TxOptions
	switch q.Action {
	case "journal", "audit", "period", "journal-period", "numbers", "prior", "conflict-originals":
		options = pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly}
	}
	tx, err := a.db.BeginTx(ctx, options)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	var d device
	if options.AccessMode == pgx.ReadOnly {
		d, err = workspaceAccess(ctx, tx, r, r.Header.Get("X-Bonfire-Event"), true)
	} else {
		if err = requireSession(ctx, tx, r, false); err != nil {
			return nil, err
		}
		if _, err = tx.Exec(ctx, "SELECT pg_advisory_xact_lock(751025)"); err != nil {
			return nil, err
		}
		d, err = lock(ctx, tx, r)
	}
	if err != nil {
		return nil, err
	}
	switch q.Action {
	case "year-carry":
		return carryYear(ctx, tx, d, q.Target, q.Stamp, q.AccountMap, q.Documented)
	case "period-close", "period-open":
		if d.Closed {
			return nil, problem{409, "This workspace is closed."}
		}
		return periodAction(ctx, tx, d, q.Action, q.Target, q.Reason)
	case "prior":
		if !keepsBooks(d.Role) {
			return nil, problem{403, "Write access is required."}
		}
		return prior(ctx, tx, d.Event, d.Accounts, q.Target)
	case "conflict-originals", "conflict-file":
		return conflictOriginals(ctx, tx, d, q.Action, q.Target)
	case "numbers":
		return numberReport(ctx, tx, d)
	case "incident", "incomplete", "return":
		if d.Closed {
			return nil, problem{409, "This workspace is closed."}
		}
		return incidentAction(ctx, tx, d, q.Action, q.Target, q.Reason)
	case "period", "journal-period":
		return a.globalPeriod(ctx, tx, d, q.Target, q.Reason, q.Action == "journal-period")
	case "copy":
		id, err := a.copyEvent(ctx, tx, d, q.Target, q.Start, q.End, q.Year, q.CopyKinds)
		if err != nil {
			return nil, err
		}
		return id, tx.Commit(ctx)
	case "journal":
		// Journal writers lock the event row before allocating IDs. Within
		// this event a later insert cannot commit ahead of an earlier writer.
		// The journal is read page by page from a cursor ("0" for the first
		// page). A request without one would hold the whole history in memory;
		// only a page loaded before paging existed sends it, and reloading fixes it.
		if q.After == "" {
			return nil, fail("Reload BONFIRE to read the journal page by page.")
		}
		after, err := strconv.ParseInt(q.After, 10, 64)
		if err != nil || after < 0 {
			return nil, fail("Invalid journal page.")
		}
		rows, err := tx.Query(ctx, `SELECT id::text AS id,recorded_at::text AS at,`+journalActorLabel+` AS username,
			concat(CASE direction WHEN -1 THEN 'Storno' ELSE 'Buchung' END,' · ',data->>'Label',' · ',(data->>'Amount'),' Cent') AS action
			FROM journal_history j WHERE j.event=$1 AND j.id>$2 ORDER BY j.id LIMIT 101`, d.Event, after)
		if err != nil {
			return nil, err
		}
		page, err := pgx.CollectRows(rows, pgx.RowToMap)
		if len(page) == 101 {
			page = page[:100]
			page[99]["next"] = page[99]["id"]
		}
		return page, err
	case "audit":
		if d.Online && d.Role != roleAdmin {
			return nil, problem{http.StatusForbidden, "Use the scoped Audit log for this workspace."}
		}
		rows, err := tx.Query(ctx, `SELECT a.at::text,`+auditActorLabel+` AS username,a.action,
			CASE WHEN a.action='Nachdruck' THEN `+auditPrintSubject+` ELSE a.subject END AS subject,
			a.actor_device::text AS device,o.local_time::text AS local_time,o.device::text AS source_device,
			o.base AS base_revision,coalesce(o.kind,'') AS kind FROM audit a
			LEFT JOIN operations o ON o.id::text=a.subject AND o.event=a.event `+auditPrintJoins+`
			WHERE a.event=$1 AND ($2='Admin' OR NOT `+auditGrant+`) ORDER BY a.id DESC LIMIT 1000`, d.Event, d.Role)
		if err != nil {
			return nil, err
		}
		items, err := pgx.CollectRows(rows, pgx.RowToMap)
		if err != nil {
			return nil, err
		}
		// Preserve the existing tail response format and withhold protected text.
		slices.Reverse(items)
		for _, item := range items {
			kind, _ := item["kind"].(string)
			action, _ := item["action"].(string)
			subject, _ := item["subject"].(string)
			// Earlier releases appended unrestricted reasons to these labels.
			// Legacy callers need the action, never its attached free text.
			action = legacyAuditAction(action)
			action, _, _ = strings.Cut(action, " · ")
			action, _, _ = strings.Cut(action, ": ")
			item["action"] = action
			if (action == "Veranstaltung bearbeitet" || action == "Geschäftsjahr bearbeitet") && !idPattern.MatchString(subject) {
				item["subject"] = auditWithheld
			}
			if kind == "donation" || sensitiveReason.MatchString(action) {
				item["action"] = "Sensitive detail withheld."
			}
			// Linked operation UUIDs are technical identifiers, even when they resemble an IBAN fragment.
			if action != "Nachdruck" && !idPattern.MatchString(subject) && sensitiveReason.MatchString(subject) {
				item["subject"] = ""
			}
			delete(item, "kind")
		}
		return items, nil
	case "accounts":
		if !keepsBooks(d.Role) || d.Closed {
			return nil, problem{403, "Write access to an open event is required."}
		}
		q.Target = d.Event
		_, err = tx.Exec(ctx, "UPDATE events SET accounts=$1 WHERE id=$2", q.Accounts, d.Event)
		if q.Accounts {
			q.Action = "Kontozuordnung aktiviert"
		} else {
			q.Action = "Kontozuordnung deaktiviert"
		}
	case "reopen", "year-reopen":
		if !keepsBooks(d.Role) {
			return nil, problem{403, "Write access is required to reopen a closing."}
		}
		q.Reason = strings.TrimSpace(q.Reason)
		if !d.Closed || chars(q.Reason) < 5 || chars(q.Reason) > 1000 {
			return nil, fail("Select a closed workspace and enter a reason for reopening it (5–1000 characters).")
		}
		var downstream bool
		if err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT FROM entries j JOIN events e ON e.id=j.event
			WHERE e.closed AND j.kind='opening' AND j.data->'Fields'->>'yearSource'=$1 AND coalesce(j.data->'Fields'->>'yearPeriod','')='')
			OR EXISTS(SELECT FROM period_closures p CROSS JOIN LATERAL jsonb_array_elements(p.snapshot) j
			WHERE p.reopened_at IS NULL AND j->>'Kind'='opening' AND j->'Data'->'Fields'->>'yearSource'=$1 AND coalesce(j->'Data'->'Fields'->>'yearPeriod','')='')`, d.Event).Scan(&downstream); err != nil {
			return nil, err
		}
		if downstream {
			return nil, problem{409, "Reopen the dependent subsequent closing first."}
		}
		if q.Action == "year-reopen" {
			y, err := yearForClosure(ctx, tx, d)
			if err != nil {
				return nil, err
			}
			if !y.Closed {
				return nil, fail("This fiscal year is already open.")
			}
			var carriedIntoClosedYear bool
			err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT FROM fire_year_counts c
				JOIN fiscal_years dest ON dest.id=c.year WHERE c.opening_source_year=$1 AND dest.closed)`, y.ID).Scan(&carriedIntoClosedYear)
			if err != nil {
				return nil, err
			}
			if carriedIntoClosedYear {
				return nil, problem{409, "Reopen the dependent subsequent fiscal year first."}
			}
			if _, err = tx.Exec(ctx, "UPDATE fiscal_years SET closed=false WHERE id=$1", y.ID); err != nil {
				return nil, err
			}
			q.Action, q.Target = "Geschäftsjahr wieder geöffnet", y.ID
		} else {
			if err = requireOpenYear(ctx, tx, d.Event); err != nil {
				return nil, err
			}
			// Its settlement sheet's result stands only for a closed event.
			var sheet bool
			if err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT FROM event_documented_results WHERE event=$1)", d.Event).Scan(&sheet); err != nil {
				return nil, err
			}
			if sheet {
				return nil, problem{409, "Remove the result of its settlement sheet before reopening this event."}
			}
			q.Action, q.Target = "Arbeitsbereich wieder geöffnet", d.Event
		}
		// Its donations' assignments stop counting: their periods' files wait.
		if err = lockWorkspacePeriods(ctx, tx, d.Event); err != nil {
			return nil, err
		}
		_, err = tx.Exec(ctx, "UPDATE events SET closed=false WHERE id=$1", d.Event)
	case "reprint":
		// A reprint is a receipt, not a decision. Free text would let any
		// granted reader append to the sealed decision evidence.
		if strings.TrimSpace(q.Reason) != "" {
			return nil, fail("Reprints are recorded without an explanation.")
		}
		var exists bool
		err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM originals WHERE event=$1 AND subject=$2)", d.Event, q.Target).Scan(&exists)
		if err == nil && !exists {
			return nil, fail("The original document is missing.")
		}
	default:
		return nil, fail("Unknown action.")
	}
	if err != nil {
		return nil, err
	}
	if err = auditDecision(ctx, tx, d.Event, d.User, q.Action+" "+auditWithheld, q.Target, q.Reason); err != nil {
		return nil, err
	}
	return true, tx.Commit(ctx)
}
