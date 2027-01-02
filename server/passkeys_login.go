package main

import (
	"context"
	"errors"
	"net/http"

	"github.com/go-webauthn/webauthn/protocol"
	"github.com/go-webauthn/webauthn/webauthn"
	"github.com/jackc/pgx/v5"
)

func (a *app) beginPasskeyLogin(ctx context.Context, w http.ResponseWriter, r *http.Request) (any, error) {
	p, err := passkeyRequest(r)
	if err != nil {
		return nil, err
	}
	tx, err := a.db.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	var options *protocol.CredentialAssertion
	var sd *webauthn.SessionData
	verified := webauthn.WithUserVerification(protocol.VerificationRequired)
	if token, pending := pendingLogin(r); pending {
		// As the second step of a sign-in only the passkeys of its account are asked for.
		var u *passkeyUser
		if u, err = pendingUser(ctx, tx, token, p.Config.RPID); err != nil {
			return nil, err
		}
		options, sd, err = p.BeginLogin(u, verified)
	} else {
		options, sd, err = p.BeginDiscoverableLogin(verified)
	}
	if err != nil {
		return nil, err
	}
	return options, issuePasskeyChallenge(ctx, tx, w, r, "login", p.Config.RPOrigins[0], passkeyCeremony{Session: *sd})
}

func (a *app) finishPasskeyLogin(ctx context.Context, w http.ResponseWriter, r *http.Request) (any, error) {
	p, err := passkeyRequest(r)
	if err != nil {
		return nil, err
	}
	c, err := a.takePasskeyChallenge(ctx, w, r, "login", p.Config.RPOrigins[0])
	if err != nil {
		return nil, err
	}
	r.Body = http.MaxBytesReader(w, r.Body, 128<<10)
	response, err := protocol.ParseCredentialRequestResponse(r)
	denied := problem{401, "Sign-in with this passkey failed."}
	if err != nil {
		return nil, denied
	}
	tx, release, err := a.beginSignInTx(ctx)
	if err != nil {
		return nil, err
	}
	defer release()
	// Asked for a known account, a passkey may leave out whose it is.
	handle := []byte(response.Response.UserHandle)
	if len(c.Session.UserID) > 0 {
		handle = c.Session.UserID
	}
	var account, role string
	var change bool
	// Serialize assertion counters and revocation with every other security change.
	err = tx.QueryRow(ctx, `SELECT u.name,u.role,u.password_change_required
		FROM users u WHERE u.name=(SELECT username FROM passkeys WHERE credential_id=$1 AND rp_id=$2)
		AND uuid_send(u.passkey_handle)=$3 AND u.active AND u.passkey_revision_at<=$4 FOR UPDATE OF u`,
		[]byte(response.RawID), p.Config.RPID, handle, c.Created).Scan(&account, &role, &change)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, denied
	}
	if err != nil {
		return nil, err
	}
	u, err := registrationUser(ctx, tx, account, p.Config.RPID)
	if err != nil {
		return nil, err
	}
	var verified *webauthn.Credential
	if len(c.Session.UserID) > 0 {
		verified, err = p.ValidateLogin(u, c.Session, response)
	} else {
		_, verified, err = p.ValidatePasskeyLogin(func(_, _ []byte) (webauthn.User, error) { return u, nil }, c.Session, response)
	}
	if err != nil || verified.Authenticator.CloneWarning {
		if _, err = tx.Exec(ctx, `WITH told AS (INSERT INTO sign_ins(username,browser,refused) VALUES($1,$2,'passkey'))
			INSERT INTO audit(username,action,subject) VALUES($1,'Anmeldung abgewiesen','Passkey')`, u.id, browserLabel(r.UserAgent())); err != nil {
			return nil, err
		}
		if err = tx.Commit(ctx); err != nil {
			return nil, err
		}
		return nil, denied
	}
	if err = setAuditActor(ctx, tx, u.id); err != nil {
		return nil, err
	}
	_, err = tx.Exec(ctx, `UPDATE passkeys SET credential=$2,last_used_at=clock_timestamp() WHERE credential_id=$1`, verified.ID, verified)
	if err != nil {
		return nil, err
	}
	if change {
		// An administrator-forced change needs the issued temporary password.
		// A passkey alone must not choose the account's next password. The
		// verified assertion still advances the stored counter, so clone
		// detection keeps up with the authenticator; no session is created.
		if err = tx.Commit(ctx); err != nil {
			return nil, err
		}
		return nil, problem{403, "Sign in with the temporary password to set a new password."}
	}
	if token, pending := pendingLogin(r); pending {
		if err = a.endPendingLogin(ctx, tx, r, token, u); err != nil {
			return nil, err
		}
	}
	token, age, err := createAccountSession(ctx, tx, r, u.id)
	if err != nil {
		return nil, err
	}
	if err = tx.Commit(ctx); err != nil {
		return nil, err
	}
	setAccountSessionCookie(w, r, token, age)
	return role, nil
}
