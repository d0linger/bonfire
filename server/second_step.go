package main

import (
	"context"
	"errors"
	"net/http"
	"strings"

	"github.com/jackc/pgx/v5"
)

// Whose sign-in needs a second step after the password: the choice of each
// account, or required for administrators or for everyone who books. The names
// are the ones in the audit log, and migration 075 checks the same list.
var secondSteps = map[string]string{
	"voluntary": "Zweiter Schritt beim Anmelden: freiwillig",
	"admins":    "Zweiter Schritt beim Anmelden: für Administratoren",
	"writers":   "Zweiter Schritt beim Anmelden: für alle, die buchen",
}

// stepGrace is for how many days an account that has no second step yet goes on
// with its password alone, after the day of the first sign-in that asks for one.
const stepGrace = "14"

// viennaDay is the day it is there now.
const viennaDay = "(now() AT TIME ZONE 'Europe/Vienna')::date"

var stepOverdue = problem{403, "This account needs a second step at sign-in, and its 14 days to set one up are over. An administrator can give it more time. If there is no other administrator, “Forgotten your password?” shows the way."}

// signInFactors is what an account can confirm a sign-in with, and whether it has to.
type signInFactors struct {
	Secret          string // the sealed secret of its authenticator
	Passkeys, Codes int    // its passkeys for this address, and the recovery codes left
	Required        bool
	Due             string // the last day without a second step, once its time runs
	Over            bool
}

// ready: a second step is set up, and works at this address.
func (f signInFactors) ready() bool { return f.Secret != "" || f.Passkeys > 0 }

// asked: the password alone does not sign the account in. An authenticator always
// asks, as it did before there was a rule; a passkey only where one is required.
func (f signInFactors) asked() bool { return f.Secret != "" || f.Required && f.Passkeys > 0 }

// stepNeeded is whether the rule covers an account u.
const stepNeeded = `CASE (SELECT second_step FROM session_policy) WHEN 'admins' THEN u.role='Admin' WHEN 'writers' THEN u.role IN ('Admin','Write') ELSE false END`

// passkeyAddress is the address passkeys work at, empty where none do.
func passkeyAddress() string {
	p, err := passkeyPolicy()
	if err != nil {
		return ""
	}
	return p.Config.RPID
}

func readFactors(ctx context.Context, db interface {
	QueryRow(context.Context, string, ...any) pgx.Row
}, account string) (f signInFactors, err error) {
	err = db.QueryRow(ctx, `SELECT coalesce(u.otp_secret,''),(SELECT count(*) FROM passkeys WHERE username=u.name AND rp_id=$2),
		(SELECT count(*) FROM recovery_codes WHERE username=u.name),`+stepNeeded+`,coalesce(u.factor_due::text,''),coalesce(u.factor_due<`+viennaDay+`,false)
		FROM users u WHERE u.name=$1`, account, passkeyAddress()).Scan(&f.Secret, &f.Passkeys, &f.Codes, &f.Required, &f.Due, &f.Over)
	return f, err
}

// factor confirms a password that was right: with a code, or without anything
// where nothing is asked for. The caller holds the account's row.
func (a *app) factor(ctx context.Context, tx pgx.Tx, name, code string) error {
	f, err := readFactors(ctx, tx, name)
	switch {
	case err != nil:
		return err
	case f.asked() && code == "":
		return factorRequired
	case f.asked():
		return a.verifyCode(ctx, tx, name, f.Secret, code)
	case !f.Required:
		return nil
	case f.Over:
		return stepOverdue
	case f.Due == "":
		_, err = tx.Exec(ctx, "UPDATE users SET factor_due="+viennaDay+"+"+stepGrace+" WHERE name=$1", name)
	}
	return err
}

// factorRemoved is asked right after an account gave up a way to confirm its
// sign-in: the last one stays where one is required, and recovery codes go with
// the last thing they stand in for. counted is false for one that confirmed no
// sign-in, such as a passkey for another address: that one can always go.
func factorRemoved(ctx context.Context, tx pgx.Tx, account string, counted bool) error {
	f, err := readFactors(ctx, tx, account)
	switch {
	case err != nil:
		return err
	case counted && f.Required && !f.ready():
		return problem{409, "This account needs a second step at sign-in. Set up another one before you remove this one."}
	case !f.asked():
		_, err = tx.Exec(ctx, "DELETE FROM recovery_codes WHERE username=$1", account)
	}
	return err
}

// missingStep tells an account that it has to set up a second step, and the last
// day it can do without. While that is empty, its time starts with the next sign-in.
type missingStep struct {
	Due  string
	Over bool
}

func readMissingStep(ctx context.Context, db authDB, account string) (*missingStep, error) {
	f, err := readFactors(ctx, db, account)
	if err != nil || !f.Required || f.ready() {
		return nil, err
	}
	return &missingStep{f.Due, f.Over}, nil
}

// pendingLogin is the token of a sign-in whose password was right and that waits
// for its second step.
func pendingLogin(r *http.Request) (string, bool) {
	return strings.CutPrefix(r.Header.Get("Authorization"), "Bonfire-Challenge ")
}

var pendingLoginExpired = problem{410, "Your session has expired. Sign in again."}

// pendingUser is whose sign-in that is, with its passkeys for this address.
func pendingUser(ctx context.Context, tx pgx.Tx, token, address string) (*passkeyUser, error) {
	var account string
	err := tx.QueryRow(ctx, `SELECT u.name FROM login_challenges c JOIN users u ON u.name=c.username
		WHERE c.token=$1 AND c.expires>now() AND c.remaining>0 AND u.active`, hash(token)).Scan(&account)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, pendingLoginExpired
	}
	if err != nil {
		return nil, err
	}
	u, err := registrationUser(ctx, tx, account, address)
	if err == nil && len(u.credentials) == 0 {
		// Removed meanwhile.
		err = pendingLoginExpired
	}
	return u, err
}

// endPendingLogin closes a sign-in that a passkey confirmed.
func (a *app) endPendingLogin(ctx context.Context, tx pgx.Tx, r *http.Request, token string, u *passkeyUser) error {
	tag, err := tx.Exec(ctx, "DELETE FROM login_challenges WHERE token=$1 AND username=$2", hash(token), u.id)
	if err != nil || tag.RowsAffected() == 0 {
		return err
	}
	return a.clearSignInAttempts(ctx, r, u.login)
}

// clearSignInAttempts takes back what the right password of a completed sign-in
// was counted as.
func (a *app) clearSignInAttempts(ctx context.Context, r *http.Request, login string) error {
	pair, source, account := loginIdentities(loginSource(r), login)
	_, err := a.loginLimits.Exec(ctx, "SELECT clear_login_attempt(date_trunc('minute',clock_timestamp()),$1,$2,$3)", pair, source, account)
	return err
}

type secondStepChange struct{ SecondStep, CurrentPassword, Code string }

// changeSecondStep sets who needs a second step. Whoever has none gets the whole
// time from the next sign-in, also where it was running already.
func (a *app) changeSecondStep(ctx context.Context, _ http.ResponseWriter, r *http.Request) (any, error) {
	var q secondStepChange
	if err := read(r, &q); err != nil {
		return nil, err
	}
	action, known := secondSteps[q.SecondStep]
	if !known {
		return nil, fail("Choose who needs a second step.")
	}
	return map[string]string{"secondStep": q.SecondStep}, a.changeSignInPolicy(ctx, r, q.CurrentPassword, q.Code, func(tx pgx.Tx, actor string, before signInPolicy) error {
		if before.SecondStep == q.SecondStep {
			return nil
		}
		if _, err := tx.Exec(ctx, `INSERT INTO session_policy(minutes,second_step) VALUES($1,$2)
			ON CONFLICT (scope) DO UPDATE SET second_step=EXCLUDED.second_step,changed_at=now()`, before.Minutes, q.SecondStep); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, "UPDATE users SET factor_due=NULL WHERE factor_due IS NOT NULL"); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, "INSERT INTO audit(username,action,subject) VALUES($1,$2,'')", actor, action)
		return err
	})
}
