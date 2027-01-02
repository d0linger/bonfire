package main

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/base32"
	"errors"
	"log"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"golang.org/x/crypto/bcrypt"
)

type selfAccount struct {
	ID, Login, Password, SessionID string
	OTP                            *string
	Revision                       int64
}

type accountCommand struct {
	Action, Password, Code, NewPassword, SessionID string
}

func (a *app) registerAccountSecurity(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/account/security", route(a.accountSecurity))
	mux.HandleFunc("POST /api/account/security", route(a.changeAccountSecurity))
	mux.HandleFunc("POST /api/account/sign-ins", route(a.knowAttempts))
}

// Serialize changes to the user before checking the session again. A request
// that was waiting behind a session revocation must observe the deletion.
func lockSelfAccount(ctx context.Context, tx pgx.Tx, r *http.Request) (selfAccount, error) {
	var u selfAccount
	denied := problem{401, "Please sign in again."}
	cookie, err := r.Cookie("bonfire_session")
	if err != nil || cookie.Value == "" {
		return u, denied
	}
	digest := hash(cookie.Value)
	err = tx.QueryRow(ctx, `SELECT u.name,coalesce(u.login_alias,u.name),u.password,u.otp_secret,u.account_revision
		FROM users u JOIN sessions s ON s.username=u.name WHERE s.token=$1 AND s.expires>clock_timestamp()
		AND u.active AND NOT u.password_change_required FOR UPDATE OF u`, digest).Scan(&u.ID, &u.Login, &u.Password, &u.OTP, &u.Revision)
	if errors.Is(err, pgx.ErrNoRows) {
		return u, denied
	}
	if err != nil {
		return u, err
	}
	var live bool
	if u.SessionID, live, err = lockLiveSession(ctx, tx, digest, u.ID, "UPDATE"); err != nil {
		return u, err
	}
	if !live {
		return u, denied
	}
	return u, setAuditActor(ctx, tx, u.ID)
}

func browserLabel(agent string) string {
	name := ""
	switch {
	case strings.Contains(agent, "Edg/") || strings.Contains(agent, "EdgiOS/") || strings.Contains(agent, "EdgA/"):
		name = "Microsoft Edge"
	case strings.Contains(agent, "OPR/"):
		name = "Opera"
	case strings.Contains(agent, "Firefox/") || strings.Contains(agent, "FxiOS/"):
		name = "Firefox"
	case strings.Contains(agent, "Chrome/") || strings.Contains(agent, "CriOS/"):
		name = "Chrome"
	case strings.Contains(agent, "Safari/"):
		name = "Safari"
	default:
		name = "Anderer Browser"
	}
	for _, pair := range [][2]string{{"iPad", "iPadOS"}, {"iPhone", "iOS"}, {"Android", "Android"}, {"Windows", "Windows"}, {"Macintosh", "macOS"}, {"Linux", "Linux"}} {
		if strings.Contains(agent, pair[0]) {
			return name + " · " + pair[1]
		}
	}
	return name
}

// createAccountSession starts a session for the installation's session
// duration, notes the sign-in for its owner, and returns the session's token
// and its lifetime in seconds for the cookie.
func createAccountSession(ctx context.Context, tx pgx.Tx, r *http.Request, username string) (string, int, error) {
	token := secret()
	var age int
	if err := tx.QueryRow(ctx, `WITH opened AS (INSERT INTO sessions(token,username,expires,browser)
			VALUES($1,$2,now()+make_interval(mins=>coalesce((SELECT minutes FROM session_policy),$4)),$3) RETURNING *),
		noted AS (INSERT INTO sign_ins(username,browser,session) SELECT username,browser,public_id FROM opened)
		SELECT ceil(extract(epoch FROM expires-now()))::int FROM opened`, hash(token), username, browserLabel(r.UserAgent()), defaultSessionMinutes).Scan(&age); err != nil {
		return "", 0, err
	}
	_, err := tx.Exec(ctx, "UPDATE users SET last_login_at=now() WHERE name=$1", username)
	return token, age, err
}

func (a *app) pruneExpiredSessions(ctx context.Context) error {
	_, err := a.db.Exec(ctx, `DELETE FROM sessions WHERE token IN (
		SELECT token FROM sessions WHERE expires<=statement_timestamp()
		ORDER BY expires LIMIT 100 FOR UPDATE SKIP LOCKED)`)
	return err
}

// expireAccess disables Read and Audit accounts whose access date has passed and ends
// their sessions, with an audit entry each. It runs every minute, so an
// auditor's access ends shortly after midnight of the day after the date.
func (a *app) expireAccess(ctx context.Context) error {
	return pgx.BeginFunc(ctx, a.db, func(tx pgx.Tx) error {
		if err := setAuditActor(ctx, tx, "service/system"); err != nil {
			return err
		}
		rows, err := tx.Query(ctx, `UPDATE users SET active=false,account_revision=account_revision+1
			WHERE active AND role IN ('Read','Audit') AND deleted_at IS NULL AND access_until IS NOT NULL AND access_until<(now() AT TIME ZONE 'Europe/Vienna')::date RETURNING name`)
		if err != nil {
			return err
		}
		names, err := pgx.CollectRows(rows, pgx.RowTo[string])
		if err != nil || len(names) == 0 {
			return err
		}
		if _, err = tx.Exec(ctx, "DELETE FROM sessions WHERE username=ANY($1)", names); err != nil {
			return err
		}
		for _, name := range names {
			if _, err = tx.Exec(ctx, "INSERT INTO audit(username,action,subject) VALUES('service/system','Zugriffsende erreicht · Konto deaktiviert',$1)", name); err != nil {
				return err
			}
		}
		return nil
	})
}

func (a *app) maintainSessions(ctx context.Context) {
	tick := time.NewTicker(time.Minute)
	defer tick.Stop()
	for {
		if err := a.pruneExpiredSessions(ctx); err != nil && ctx.Err() == nil {
			log.Printf("expired session cleanup failed (%T)", err)
		}
		if err := a.pruneSignIns(ctx); err != nil && ctx.Err() == nil {
			log.Printf("sign-in list cleanup failed (%T)", err)
		}
		if err := a.pruneTasks(ctx); err != nil && ctx.Err() == nil {
			log.Printf("cleanup of finished tasks failed (%T)", err)
		}
		if err := a.expireAccess(ctx); err != nil && ctx.Err() == nil {
			log.Printf("access expiry failed (%T)", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}

// setAccountSessionCookie hands the browser a session token for the
// session's remaining lifetime in seconds.
func setAccountSessionCookie(w http.ResponseWriter, r *http.Request, token string, age int) {
	writeSessionCookie(w, r, token, max(age, 1))
}

func writeSessionCookie(w http.ResponseWriter, r *http.Request, token string, age int) {
	cookie := &http.Cookie{Name: "bonfire_session", Value: token, Path: "/api", MaxAge: age, HttpOnly: true, Secure: true, SameSite: http.SameSiteStrictMode}
	http.SetCookie(w, cookie)
}

type personalSession struct {
	ID      string    `json:"id"`
	Current bool      `json:"current"`
	Agent   string    `json:"agent"`
	Created time.Time `json:"created"`
	Expires time.Time `json:"expires"`
}

func (a *app) accountSecurity(ctx context.Context, w http.ResponseWriter, r *http.Request) (any, error) {
	tx, err := a.db.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	u, err := lockSelfAccount(ctx, tx, r)
	if err != nil {
		return nil, err
	}
	f, err := readFactors(ctx, tx, u.ID)
	if err != nil {
		return nil, err
	}
	rows, err := tx.Query(ctx, `SELECT public_id::text,public_id=$2,coalesce(nullif(browser,''),'Unknown browser'),started_at,expires
		FROM sessions WHERE username=$1 AND expires>now() ORDER BY (public_id=$2) DESC,started_at DESC`, u.ID, u.SessionID)
	if err != nil {
		return nil, err
	}
	sessions, err := pgx.CollectRows(rows, pgx.RowToStructByPos[personalSession])
	if err != nil {
		return nil, err
	}
	days, err := readSignIns(ctx, tx, u.ID, u.SessionID)
	if err != nil {
		return nil, err
	}
	told, err := readAttempts(ctx, tx, u.ID, r)
	if err != nil {
		return nil, err
	}
	return map[string]any{"login": u.Login, "mfa": u.OTP != nil, "recoveryRemaining": f.Codes, "sessions": sessions,
		"signIns": days, "attempts": told,
		"step": map[string]any{"required": f.Required, "ready": f.ready(), "asked": f.asked(), "due": f.Due, "over": f.Over}}, tx.Commit(ctx)
}

// Step-up attempts have a separate bounded namespace from login attempts.
func (a *app) reserveSecurityAttempt(key string) error {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.resetAttemptWindow()
	if a.attempts[key] >= 8 {
		return problem{429, "Too many attempts. Try again in one minute."}
	}
	a.attempts[key]++
	return nil
}
func (a *app) clearSecurityAttempts(key string) {
	a.mu.Lock()
	delete(a.attempts, key)
	a.mu.Unlock()
}

func (a *app) verifySelfPassword(ctx context.Context, tx pgx.Tx, u selfAccount, password, code string) error {
	k := "\x00password:" + u.ID
	if err := a.reserveSecurityAttempt(k); err != nil {
		return err
	}
	if len(password) > 72 || bcrypt.CompareHashAndPassword([]byte(u.Password), []byte(password)) != nil {
		return problem{403, "Check your current password."}
	}
	if u.OTP != nil {
		if err := a.verifyCode(ctx, tx, u.ID, *u.OTP, strings.TrimSpace(code)); err != nil {
			var p problem
			if errors.As(err, &p) && p.code != 429 {
				return problem{403, "The second factor is invalid or has already been used."}
			}
			return err
		}
	}
	a.clearSecurityAttempts(k)
	return nil
}

func invalidateOtherSessions(ctx context.Context, tx pgx.Tx, u selfAccount) error {
	if _, err := tx.Exec(ctx, "DELETE FROM sessions WHERE username=$1 AND public_id::text<>$2", u.ID, u.SessionID); err != nil {
		return err
	}
	for _, sql := range []string{
		"DELETE FROM login_challenges WHERE username=$1",
		"DELETE FROM password_changes WHERE username=$1",
		"DELETE FROM mfa_enrollments WHERE username=$1",
		"UPDATE users SET account_revision=account_revision+1 WHERE name=$1",
	} {
		if _, err := tx.Exec(ctx, sql, u.ID); err != nil {
			return err
		}
	}
	return nil
}

func newRecoveryCodes(ctx context.Context, tx pgx.Tx, username string) ([]string, error) {
	if _, err := tx.Exec(ctx, "DELETE FROM recovery_codes WHERE username=$1", username); err != nil {
		return nil, err
	}
	codes := make([]string, 8)
	for i := range codes {
		codes[i] = secret()[:16]
		if _, err := tx.Exec(ctx, "INSERT INTO recovery_codes(username,digest) VALUES($1,$2)", username, hash(codes[i])); err != nil {
			return nil, err
		}
	}
	return codes, nil
}

func (a *app) beginAuthenticator(ctx context.Context, tx pgx.Tx, u selfAccount) (map[string]string, error) {
	if u.OTP != nil {
		return nil, problem{409, "An authenticator is already configured."}
	}
	if _, err := tx.Exec(ctx, "DELETE FROM mfa_enrollments WHERE expires<=now() OR (username=$1 AND binding=$2)", u.ID, u.SessionID); err != nil {
		return nil, err
	}
	var random [20]byte
	rand.Read(random[:])
	value := base32.StdEncoding.WithPadding(base32.NoPadding).EncodeToString(random[:])
	sealed, err := a.totp.seal(u.ID, "enroll:"+u.SessionID, value)
	if err != nil {
		return nil, err
	}
	if _, err := tx.Exec(ctx, "INSERT INTO mfa_enrollments(username,binding,revision,secret) VALUES($1,$2,$3,$4)", u.ID, u.SessionID, u.Revision, sealed); err != nil {
		return nil, err
	}
	uri := "otpauth://totp/BONFIRE:" + url.PathEscape(u.Login) + "?" + url.Values{"issuer": {"BONFIRE"}, "secret": {value}, "digits": {"6"}, "period": {"30"}, "algorithm": {"SHA1"}}.Encode()
	return map[string]string{"secret": value, "uri": uri}, nil
}

func (a *app) confirmAuthenticator(ctx context.Context, tx pgx.Tx, u selfAccount, code, givenSecret string) ([]string, error) {
	if u.OTP != nil {
		return nil, problem{409, "An authenticator is already configured."}
	}
	var seed string
	err := tx.QueryRow(ctx, `SELECT secret FROM mfa_enrollments WHERE username=$1 AND binding=$2 AND revision=$3 AND expires>clock_timestamp()`, u.ID, u.SessionID, u.Revision).Scan(&seed)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, problem{410, "Setup expired. Start again."}
	}
	if err != nil {
		return nil, err
	}
	seed, err = a.totp.open(u.ID, "enroll:"+u.SessionID, seed)
	if err != nil {
		return nil, err
	}
	k := "\x00enroll:" + u.ID
	if err = a.reserveSecurityAttempt(k); err != nil {
		return nil, err
	}
	step, ok := otpMatch(seed, strings.TrimSpace(code), time.Now())
	if !ok || (givenSecret != "" && subtle.ConstantTimeCompare([]byte(seed), []byte(givenSecret)) != 1) {
		return nil, fail("Invalid confirmation code.")
	}
	a.clearSecurityAttempts(k)
	sealed, err := a.totp.seal(u.ID, "active", seed)
	if err != nil {
		return nil, err
	}
	if _, err = tx.Exec(ctx, "UPDATE users SET otp_secret=$1,otp_last=$2,factor_due=NULL WHERE name=$3", sealed, step, u.ID); err != nil {
		return nil, err
	}
	if err = invalidateOtherSessions(ctx, tx, u); err != nil {
		return nil, err
	}
	codes, err := newRecoveryCodes(ctx, tx, u.ID)
	if err != nil {
		return nil, err
	}
	return codes, accountSecurityAudit(ctx, tx, u, "TOTP eingerichtet")
}

func accountSecurityAudit(ctx context.Context, tx pgx.Tx, u selfAccount, action string) error {
	_, err := tx.Exec(ctx, "INSERT INTO audit(username,action,subject) VALUES($1,$2,$1)", u.ID, action)
	return err
}

func (a *app) changeAccountSecurity(ctx context.Context, w http.ResponseWriter, r *http.Request) (any, error) {
	var q accountCommand
	if err := read(r, &q); err != nil {
		return nil, err
	}
	tx, err := a.db.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	u, err := lockSelfAccount(ctx, tx, r)
	if err != nil {
		return nil, err
	}
	switch q.Action {
	case "mfa-confirm":
		codes, err := a.confirmAuthenticator(ctx, tx, u, q.Code, "")
		if err != nil {
			return nil, err
		}
		return map[string]any{"codes": codes}, tx.Commit(ctx)
	case "revoke", "revoke-others":
		if q.Action == "revoke" {
			if !idPattern.MatchString(q.SessionID) || q.SessionID == u.SessionID {
				return nil, fail("Select another session belonging to this account.")
			}
			tag, err := tx.Exec(ctx, "DELETE FROM sessions WHERE username=$1 AND public_id=$2 AND expires>now()", u.ID, q.SessionID)
			if err != nil {
				return nil, err
			}
			if tag.RowsAffected() != 1 {
				return nil, problem{404, "This session is no longer active."}
			}
			err = accountSecurityAudit(ctx, tx, u, "Eigene Sitzung widerrufen")
			if err != nil {
				return nil, err
			}
		} else {
			if err = invalidateOtherSessions(ctx, tx, u); err != nil {
				return nil, err
			}
			if err = accountSecurityAudit(ctx, tx, u, "Andere eigene Sitzungen widerrufen"); err != nil {
				return nil, err
			}
		}
		return true, tx.Commit(ctx)
	case "mfa-begin", "password", "mfa-disable", "recovery":
		if err = a.verifySelfPassword(ctx, tx, u, q.Password, q.Code); err != nil {
			return nil, err
		}
	default:
		return nil, fail("Unknown account action.")
	}
	if q.Action == "mfa-begin" {
		setup, err := a.beginAuthenticator(ctx, tx, u)
		if err != nil {
			return nil, err
		}
		return setup, tx.Commit(ctx)
	}
	var rotated string
	var rotatedAge int
	var out any = true
	var action string
	switch q.Action {
	case "password":
		if q.Password == q.NewPassword {
			return nil, fail("Choose a different password.")
		}
		digest, err := accountPassword(q.NewPassword)
		if err != nil {
			return nil, err
		}
		if _, err = tx.Exec(ctx, "UPDATE users SET password=$1 WHERE name=$2", string(digest), u.ID); err != nil {
			return nil, err
		}
		// The session keeps its end; the new cookie lasts as long as it does.
		rotated = secret()
		if err = tx.QueryRow(ctx, "UPDATE sessions SET token=$1 WHERE public_id=$2 RETURNING ceil(extract(epoch FROM expires-now()))::int", hash(rotated), u.SessionID).Scan(&rotatedAge); err != nil {
			return nil, err
		}
		if _, err = tx.Exec(ctx, "UPDATE devices SET expires=least(now(),expires) WHERE username=$1 AND NOT online_actor", u.ID); err != nil {
			return nil, err
		}
		action = "Eigenes Passwort geändert"
	case "mfa-disable":
		if u.OTP == nil {
			return nil, fail("No authenticator configured.")
		}
		if _, err = tx.Exec(ctx, "UPDATE users SET otp_secret=NULL,otp_last=-1 WHERE name=$1", u.ID); err != nil {
			return nil, err
		}
		if err = factorRemoved(ctx, tx, u.ID, true); err != nil {
			return nil, err
		}
		action = "Eigener Authenticator deaktiviert"
	case "recovery":
		f, err := readFactors(ctx, tx, u.ID)
		if err != nil {
			return nil, err
		}
		if !f.asked() {
			return nil, fail("Set up an authenticator first.")
		}
		codes, err := newRecoveryCodes(ctx, tx, u.ID)
		if err != nil {
			return nil, err
		}
		out = map[string]any{"codes": codes}
		action = "Eigene Recoverycodes erneuert"
	}
	if err = invalidateOtherSessions(ctx, tx, u); err != nil {
		return nil, err
	}
	if err = accountSecurityAudit(ctx, tx, u, action); err != nil {
		return nil, err
	}
	if err = tx.Commit(ctx); err != nil {
		return nil, err
	}
	if rotated != "" {
		setAccountSessionCookie(w, r, rotated, rotatedAge)
	}
	return out, nil
}
