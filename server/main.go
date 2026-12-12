package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"log/slog"
	"mime"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/crypto/bcrypt"

	schema "github.com/d0linger/bonfire/migrations"
)

// The schema steps, named like 001.sql.
var migrations = schema.Files

type app struct {
	lastIntegrity     atomic.Pointer[auditVerification]
	integrityMu       sync.Mutex
	totp              totpStorage
	db                *pgxpool.Pool
	mu                sync.Mutex
	attempts          map[string]int
	loginLimits       *pgxpool.Pool
	disclosure        *pgxpool.Pool
	verificationSlots chan struct{}
	lockSlots         chan struct{}
	reset             time.Time
}
type problem struct {
	code    int
	message string
}

func (p problem) Error() string { return p.message }
func fail(s string) error       { return problem{422, s} }

// fieldProblem is a refusal that names the request field it concerns and a
// stable code, so the interface can mark that field whatever the wording.
// errors.As still finds the problem inside.
type fieldProblem struct {
	problem
	field, key string
}

func (f fieldProblem) Unwrap() error { return f.problem }

// failField refuses a value of one field: field is its JSON name, key a code
// such as "amount_invalid".
func failField(field, key, message string) error {
	return fieldProblem{problem{422, message}, field, key}
}

// acceptsJSON reports whether the Accept header names application/json with
// a quality above zero and at most one; "application/json;q=0" rules JSON out,
// as does a quality that is no number, such as NaN.
func acceptsJSON(r *http.Request) bool {
	for _, part := range strings.Split(strings.Join(r.Header.Values("Accept"), ","), ",") {
		media, params, err := mime.ParseMediaType(strings.TrimSpace(part))
		if err != nil || media != "application/json" {
			continue
		}
		if q, ok := params["q"]; ok {
			if quality, err := strconv.ParseFloat(q, 64); err != nil || !(quality > 0 && quality <= 1) {
				continue
			}
		}
		return true
	}
	return false
}

// A client that accepts JSON gets a refusal as {"message", "code", "field"};
// any other gets the message as plain text, as before.
func writeProblem(w http.ResponseWriter, r *http.Request, p problem, err error) {
	if !acceptsJSON(r) {
		http.Error(w, p.message, p.code)
		return
	}
	answer := struct {
		Message string `json:"message"`
		Code    string `json:"code,omitempty"`
		Field   string `json:"field,omitempty"`
	}{Message: p.message}
	var named fieldProblem
	if errors.As(err, &named) {
		answer.Code, answer.Field = named.key, named.field
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(p.code)
	if json.NewEncoder(w).Encode(answer) != nil {
		failedRequests.Add(1)
	}
}

var onlineSaveErrors atomic.Uint64
var rejectedSync atomic.Uint64
var failedRequests atomic.Uint64

type endpoint func(context.Context, http.ResponseWriter, *http.Request) (any, error)

func route(fn endpoint) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		r.Body = http.MaxBytesReader(w, r.Body, 16<<20)
		result, err := fn(r.Context(), w, r)
		if err != nil {
			if r.URL.Path == "/api/sync" {
				rejectedSync.Add(1)
			}
			failedRequests.Add(1)
			var p problem
			if !errors.As(err, &p) {
				var databaseError *pgconn.PgError
				if errors.As(err, &databaseError) && (databaseError.Code == "40P01" || databaseError.Code == "40001" || databaseError.Code == "55P03") {
					p = problem{409, "A concurrent change interrupted this request. Refresh and try again."}
				} else {
					p = problem{500, "The database operation failed."}
					// The pattern is the route as registered, never the URL or its
					// query; the ID in the answer finds this line in the log.
					id := requestID(r.Context())
					if id == "" {
						id = uuid()
						w.Header().Set("X-Request-ID", id)
					}
					slog.Error("request failed", "route", r.Pattern, "id", id, "class", fmt.Sprintf("%T", err)) // #nosec G706 -- r.Pattern is the pattern the route was registered with, never request data.
				}
			}
			if r.Method == http.MethodPost && r.URL.Path == "/api/online" && p.code >= 500 {
				onlineSaveErrors.Add(1)
			}
			writeProblem(w, r, p, err)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		if err := json.NewEncoder(w).Encode(result); err != nil {
			failedRequests.Add(1)
		}
	}
}
func read(r *http.Request, v any) error {
	d := json.NewDecoder(r.Body)
	d.DisallowUnknownFields()
	if d.Decode(v) != nil || d.Decode(new(any)) != io.EOF {
		return fail("Invalid input.")
	}
	return nil
}
func uuid() string {
	var b [16]byte
	rand.Read(b[:])
	b[6] = b[6]&15 | 64
	b[8] = b[8]&63 | 128
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[:4], b[4:6], b[6:8], b[8:10], b[10:])
}
func secret() string {
	b := make([]byte, 32)
	rand.Read(b)
	return base64.RawURLEncoding.EncodeToString(b)
}
func hash(s string) []byte { b := sha256.Sum256([]byte(s)); return b[:] }
func (a *app) auth(ctx context.Context, r *http.Request) (string, string, error) {
	return a.authenticate(ctx, a.db, r)
}

type authDB interface {
	factorExecutor
	Begin(context.Context) (pgx.Tx, error)
	QueryRow(context.Context, string, ...any) pgx.Row
}

// trustedProxies comes from BONFIRE_TRUSTED_PROXIES (comma-separated CIDRs).
// Empty means no proxy is trusted and the TCP peer is the client identity.
var trustedProxies []netip.Prefix

func parseTrustedProxies(v string) ([]netip.Prefix, error) {
	var out []netip.Prefix
	for _, s := range strings.Split(v, ",") {
		if s = strings.TrimSpace(s); s == "" {
			continue
		}
		p, err := netip.ParsePrefix(s)
		if err != nil {
			// A zoned address (fe80::1%eth0) cannot match a peer prefix.
			if a, aerr := netip.ParseAddr(s); aerr == nil && a.Zone() == "" {
				p, err = a.Unmap().Prefix(a.Unmap().BitLen())
			}
		}
		if err == nil && p.Addr().Is4In6() {
			// Peers are compared unmapped, so store mapped prefixes as IPv4.
			if p.Bits() < 96 {
				err = fmt.Errorf("mapped prefix shorter than /96")
			} else {
				p = netip.PrefixFrom(p.Addr().Unmap(), p.Bits()-96)
			}
		}
		if err != nil {
			return nil, fmt.Errorf("BONFIRE_TRUSTED_PROXIES: %q is not an address or CIDR", s)
		}
		out = append(out, p.Masked())
	}
	return out, nil
}

func trustedPeer(a netip.Addr) bool {
	a = a.Unmap()
	for _, p := range trustedProxies {
		if p.Contains(a) {
			return true
		}
	}
	return false
}

// loginSource is the client identity for every per-source limiter. Forwarded
// addresses count only from a configured trusted proxy, and only the rightmost
// address that is not itself a trusted proxy is used. A client cannot rotate
// the identity by sending its own X-Forwarded-For header.
func loginSource(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = r.RemoteAddr
	}
	peer, err := netip.ParseAddr(host)
	if err != nil || !trustedPeer(peer) {
		return host
	}
	hops := strings.Split(strings.Join(r.Header.Values("X-Forwarded-For"), ","), ",")
	for i := len(hops) - 1; i >= 0; i-- {
		a, err := netip.ParseAddr(strings.TrimSpace(hops[i]))
		if err != nil {
			return host
		}
		if !trustedPeer(a) {
			return a.Unmap().String()
		}
	}
	return host
}

func loginIdentities(source, name string) (pair, host, account []byte) {
	return hash("pair|" + source + "|" + name), hash("source|" + source), hash("account|" + name)
}

func (a *app) resetAttemptWindow() {
	if time.Now().After(a.reset) {
		clear(a.attempts)
		a.reset = time.Now().Add(time.Minute)
	}
}

// beginSignInTx starts a sign-in transaction that may wait for an account
// lock. It takes a lock slot first and refuses at once when the bound is
// full, so such transactions never occupy more than half the pool. The
// transaction stays the caller's: factor checks, recovery codes and the
// session it creates commit together. release ends it (a no-op after
// Commit) and frees the slot.
func (a *app) beginSignInTx(ctx context.Context) (pgx.Tx, func(), error) {
	select {
	case a.lockSlots <- struct{}{}:
	default:
		return nil, nil, problem{429, "Sign-in is busy. Try again shortly."}
	}
	tx, err := a.db.Begin(ctx)
	if err != nil {
		<-a.lockSlots
		return nil, nil, err
	}
	return tx, func() {
		_ = tx.Rollback(ctx)
		<-a.lockSlots
	}, nil
}

// lockSlotCount bounds the sign-ins that may wait for an account lock to half
// of the pool, so the other half keeps serving every other request. A pool of
// a single connection has nothing to keep free and gets one slot.
func lockSlotCount(poolSize int32) int {
	return max(1, int(poolSize)/2)
}

// authenticate verifies a session or Basic credentials and returns the account and role.
func (a *app) authenticate(ctx context.Context, db authDB, r *http.Request) (string, string, error) {
	name, role, _, err := a.authenticateDigest(ctx, db, r)
	return name, role, err
}

// authenticateDigest also returns, for Basic credentials, the account state
// they were verified against (password digest and account revision), or an
// empty proof for a session. A caller can then detect a later password or
// second-factor change without verifying the one-use factor again.
func (a *app) authenticateDigest(ctx context.Context, db authDB, r *http.Request) (string, string, basicProof, error) {
	name, pw, ok := r.BasicAuth()
	name = loginName(name)
	deny := problem{401, "Sign-in failed."}
	if !ok && r.URL.Path != "/api/login" {
		if c, err := r.Cookie("bonfire_session"); err == nil {
			// A separate variable keeps the session's account apart from the
			// submitted Basic login, which feeds the limiter keys below.
			var sessionUser, role string
			err = db.QueryRow(ctx, "SELECT u.name,u.role FROM sessions s JOIN users u ON u.name=s.username WHERE s.token=$1 AND s.expires>now() AND u.active AND NOT u.password_change_required", hash(c.Value)).Scan(&sessionUser, &role)
			if err == nil {
				return sessionUser, role, basicProof{}, nil
			}
			if !errors.Is(err, pgx.ErrNoRows) {
				return "", "", basicProof{}, err
			}
		}
	}
	if !ok || !validLoginName(name) || len(pw) > 72 {
		return "", "", basicProof{}, deny
	}
	// A slot bounds concurrent password hashing. It is released before the
	// request can wait for an account lock, so waiters never hold slots.
	select {
	case a.verificationSlots <- struct{}{}:
	default:
		return "", "", basicProof{}, problem{429, "Sign-in is busy. Try again shortly."}
	}
	slotHeld := true
	releaseSlot := func() {
		if slotHeld {
			slotHeld = false
			<-a.verificationSlots
		}
	}
	defer releaseSlot()
	// Phase 1 runs single statements on db: with the pool, no connection is
	// held while the limiter and the password hash run, and no row is locked.
	var role, account string
	err := db.QueryRow(ctx, "SELECT role,name FROM users WHERE coalesce(login_alias,name)=$1 AND active", name).Scan(&role, &account)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return "", "", basicProof{}, err
	}
	knownAccount := err == nil
	// Every limiter dimension uses the submitted identifier, known or not, so
	// a full bucket looks the same for real and invented names. Each active
	// account has exactly one login identifier, which keeps the per-account
	// limit. Rows stay bounded by the per-source cap and expire with the window.
	pair, source, accountKey := loginIdentities(loginSource(r), name)
	var slot *time.Time
	if limitErr := a.loginLimits.QueryRow(ctx, "SELECT reserve_login_attempt($1,$2,$3)", pair, source, accountKey).Scan(&slot); limitErr != nil {
		return "", "", basicProof{}, limitErr
	}
	if slot == nil {
		return "", "", basicProof{}, problem{429, "Too many sign-in attempts. Try again shortly."}
	}
	// Only fetch the password digest after rate limiting. Both real accounts
	// and unknown names perform the same cost-12 bcrypt verification.
	digest := "$2a$12$....................................................."
	var changeRequired bool
	if knownAccount {
		if err := db.QueryRow(ctx, "SELECT password,password_change_required FROM users WHERE name=$1", account).Scan(&digest, &changeRequired); err != nil {
			return "", "", basicProof{}, err
		}
	}
	passwordOK := bcrypt.CompareHashAndPassword([]byte(digest), []byte(pw)) == nil
	releaseSlot()
	if !passwordOK || !knownAccount || (changeRequired && r.URL.Path != "/api/login") {
		return "", "", basicProof{}, deny
	}
	// Phase 2 holds a connection and may wait for another sign-in of the
	// same account. lockSlots (half the pool, see lockSlotCount) bounds such
	// waits so they never take every connection; a full bound refuses at once.
	// Basic authentication can consume a recovery code, so verification, the
	// account lock and its audit actor stay on one transaction until commit.
	// A caller that passes its own transaction took its slot through
	// beginSignInTx (login, mfa) or is an authenticated request.
	tx, callerOwnsTx := db.(pgx.Tx)
	if !callerOwnsTx {
		var release func()
		if tx, release, err = a.beginSignInTx(ctx); err != nil {
			return "", "", basicProof{}, err
		}
		defer release()
	}
	// Lock the account only after the password matched. The second factor
	// and any recovery code then run under the lock, against the same
	// password, role, status and revision that were verified. The revision
	// in the returned proof is read here, before the factor check, and the
	// row lock keeps the account unchanged until commit, so the proof always
	// describes the state the factor was checked against. Consuming a TOTP
	// step or a recovery code changes otp_last or recovery_codes only, never
	// account_revision, so a successful sign-in never voids its own proof.
	var revision int64
	// The submitted login must still name this account under the lock; an
	// alias changed while the password was checked no longer signs in.
	err = tx.QueryRow(ctx, `SELECT role,account_revision FROM users WHERE name=$1 AND active AND password=$2
		AND (NOT password_change_required OR $3) AND coalesce(login_alias,name)=$4 FOR UPDATE`, account, digest, r.URL.Path == "/api/login", name).Scan(&role, &revision)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", "", basicProof{}, deny
	}
	if err != nil {
		return "", "", basicProof{}, err
	}
	if err := setAuditActor(ctx, tx, account); err != nil {
		return "", "", basicProof{}, err
	}
	if err := a.factor(ctx, tx, account, r.Header.Get("X-Bonfire-OTP")); err != nil {
		return "", "", basicProof{}, err
	}
	if _, err := a.loginLimits.Exec(ctx, "SELECT clear_login_attempt($1,$2,$3,$4)", *slot, pair, source, accountKey); err != nil {
		return "", "", basicProof{}, err
	}
	if !callerOwnsTx {
		if err := tx.Commit(ctx); err != nil {
			return "", "", basicProof{}, err
		}
	}
	return account, role, basicProof{account, digest, revision}, nil
}

type event struct {
	ID, Name, Starts, Ends    string
	Closed, Accounts, General bool
	Year                      string
}

type listedEvent struct {
	event
	ReceiptsCents    *int64 `json:",omitempty"`
	PaidCents        *int64 `json:",omitempty"`
	OutstandingCents *int64 `json:",omitempty"`
	// A closing record exists. A closed event without one was added to a
	// closed fiscal year and can still be deleted.
	Documented bool `json:",omitempty"`
	// Its result is the one its settlement sheet states.
	SheetResult bool `json:",omitempty"`
	// Cashbook bookings are assigned to it, so it cannot be deleted.
	Assigned bool `json:",omitempty"`
}

func (a *app) events(ctx context.Context, w http.ResponseWriter, r *http.Request) (any, error) {
	name, role, proof, err := a.authenticateDigest(ctx, a.db, r)
	if err != nil {
		return nil, err
	}
	if r.Method == "POST" {
		if !keepsBooks(role) {
			return nil, problem{403, "Write access is required."}
		}
		var e event
		if err = read(r, &e); err != nil {
			return nil, err
		}
		e.Name = strings.TrimSpace(e.Name)
		if !validEventDetails(e.Name, e.Starts, e.Ends) {
			return nil, fail("Check the name and date range.")
		}
		return a.createEvent(ctx, r, proof, e)
	}
	year := r.URL.Query().Get("year")
	if year != "" && !idPattern.MatchString(year) {
		return nil, fail("Invalid fiscal year.")
	}
	overview := r.URL.Query().Get("overview") == "1"
	rows, err := a.db.Query(ctx, `SELECT e.id::text,name,starts::text,ends::text,closed,accounts,general_ledger,coalesce(fiscal_year::text,''),
		t.receipts+(SELECT coalesce(sum(amount),0)::bigint FROM wallet_receipt_links WHERE event=e.id AND $4),t.paid,t.outstanding,
		EXISTS(SELECT FROM event_closures WHERE event=e.id),EXISTS(SELECT FROM event_documented_results WHERE event=e.id),
		EXISTS(SELECT FROM event_bookings WHERE event=e.id)
	    FROM events e LEFT JOIN LATERAL (
			SELECT coalesce(sum(CASE WHEN kind='refund' THEN -amount ELSE amount END)
					FILTER (WHERE kind IN ('income','donation','payment','presale','card','refund')),0)::bigint AS receipts,
				coalesce(sum(amount) FILTER (WHERE kind IN ('expense','reimbursement','fee')),0)::bigint AS paid,
				coalesce(sum(CASE WHEN kind='outlay' THEN amount ELSE -amount END)
					FILTER (WHERE kind IN ('outlay','reimbursement')),0)::bigint AS outstanding
			FROM (SELECT kind,(data->>'Amount')::bigint AS amount FROM entries
				WHERE event=e.id AND $4 AND NOT e.general_ledger
				AND kind IN ('income','donation','payment','presale','card','refund','expense','reimbursement','fee','outlay')
				-- Cashbook bookings assigned to the event count in its result.
				UNION ALL SELECT j.kind,(j.data->>'Amount')::bigint FROM event_bookings b JOIN entries j ON j.event=b.ledger AND j.id=b.entry
				WHERE b.event=e.id AND $4 AND NOT e.general_ledger
				-- The result of a settlement sheet stands for an event without bookings.
				UNION ALL SELECT x.kind,x.amount FROM event_documented_results s,
					LATERAL (VALUES ('income',s.receipts),('expense',s.costs)) x(kind,amount)
				WHERE s.event=e.id AND $4 AND NOT e.general_ledger) AS amounts
		) t ON $4 AND NOT e.general_ledger
	    WHERE ($1 IN ('Admin','Write') OR e.id IN (SELECT event FROM grants_event WHERE username=$2))
	    AND (($3='' AND NOT $4) OR fiscal_year IS NOT DISTINCT FROM nullif($3,'')::uuid)
	    ORDER BY general_ledger DESC,starts DESC,name,e.id`, role, name, year, overview)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (listedEvent, error) {
		var e listedEvent
		err := row.Scan(&e.ID, &e.Name, &e.Starts, &e.Ends, &e.Closed, &e.Accounts, &e.General, &e.Year,
			&e.ReceiptsCents, &e.PaidCents, &e.OutstandingCents, &e.Documented, &e.SheetResult, &e.Assigned)
		return e, err
	})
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
func audit(ctx context.Context, tx pgx.Tx, event, user, act, subject string) error {
	_, err := tx.Exec(ctx, "INSERT INTO audit(event,username,action,subject) VALUES($1,$2,$3,$4)", event, user, act, subject)
	return err
}

type device struct {
	Donor                                bool
	ID, User, Role, Event, IncidentState string
	Block, Last, DigitalCount            int64
	Sealed, Closed, Accounts, Online     bool
}

func lock(ctx context.Context, tx pgx.Tx, r *http.Request) (device, error) {
	var d device
	if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock_shared(751025)"); err != nil {
		return d, err
	}
	if r.URL.Path == "/api/online" || (r.URL.Path == "/api/manage" || r.URL.Path == "/api/donation-reports") && r.Header.Get("X-Bonfire-Event") != "" {
		return lockOnline(ctx, tx, r)
	}
	if !offlineEnabled() {
		return d, problem{403, "Offline entry is disabled."}
	}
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
func date(s string) bool {
	_, err := time.Parse("2006-01-02", s)
	return err == nil && s >= "0001-01-01"
}

// migrateDatabase brings the database to this build's schema and gives the
// application roles their logins. The backup worker runs it when it starts,
// because it already holds the owner's password; the app never does.
func migrateDatabase(ctx context.Context, db *pgxpool.Pool) error {
	if err := initialize(ctx, db); err != nil {
		return err
	}
	return configureRuntime(ctx, db)
}

// requireCurrentSchema keeps the app from serving a database this build has
// not migrated, such as one the backup worker has not reached yet.
func requireCurrentSchema(ctx context.Context, db *pgxpool.Pool) error {
	files, err := migrations.ReadDir(".")
	if err != nil {
		return err
	}
	var version int
	var refused *pgconn.PgError
	switch err = db.QueryRow(ctx, "SELECT coalesce(max(version), 0) FROM migrations").Scan(&version); {
	case errors.As(err, &refused):
		// Only the code: PostgreSQL's message can quote stored values.
		return fmt.Errorf("The database refused reading the schema version (SQLSTATE %s).", refused.Code)
	case err != nil:
		return errors.New("The schema version could not be read from the database.")
	case version != len(files):
		return fmt.Errorf("The database is not at schema version %d. The backup worker migrates it when it starts; start the worker first.", len(files))
	}
	return nil
}

func initialize(ctx context.Context, db *pgxpool.Pool) error {
	tx, err := db.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if _, err = tx.Exec(ctx, "SELECT pg_advisory_xact_lock(751024)"); err != nil {
		return err
	}
	if _, err = tx.Exec(ctx, "CREATE TABLE IF NOT EXISTS migrations(version int PRIMARY KEY, digest text NOT NULL)"); err != nil {
		return err
	}
	sql, _ := migrations.ReadFile("001.sql")
	sum := migrationHash(sql, false)
	var saved string
	err = tx.QueryRow(ctx, "SELECT digest FROM migrations WHERE version=1").Scan(&saved)
	if errors.Is(err, pgx.ErrNoRows) {
		if _, err = tx.Exec(ctx, string(sql)); err != nil {
			return err
		}
		if _, err = tx.Exec(ctx, "INSERT INTO migrations VALUES(1,$1)", sum); err != nil {
			return err
		}
		pw := os.Getenv("BONFIRE_ADMIN_PASSWORD")
		if len(pw) < 14 || len(pw) > 72 {
			return errors.New("The initial password must be between 14 and 72 bytes long.")
		}
		name, err := bootstrapLogin(os.Getenv("BONFIRE_ADMIN_USERNAME"))
		if err != nil {
			return err
		}
		digest, err := bcrypt.GenerateFromPassword([]byte(pw), 12)
		if err != nil {
			return err
		}
		if _, err = tx.Exec(ctx, "INSERT INTO users VALUES($1,$2,'Leitung',true)", name, string(digest)); err != nil {
			return err
		}
	} else if err != nil || (saved != sum && saved != migrationHash(sql, true)) {
		return errors.New("The migration state could not be verified.")
	}
	upgrade, _ := migrations.ReadFile("002.sql")
	checksum := migrationHash(upgrade, false)
	err = tx.QueryRow(ctx, "SELECT digest FROM migrations WHERE version=2").Scan(&saved)
	if errors.Is(err, pgx.ErrNoRows) {
		if _, err = tx.Exec(ctx, string(upgrade)); err != nil {
			return err
		}
		if _, err = tx.Exec(ctx, "INSERT INTO migrations VALUES(2,$1)", checksum); err != nil {
			return err
		}
	} else if err != nil || (saved != checksum && saved != migrationHash(upgrade, true)) {
		return errors.New("Migration 2 does not match.")
	}
	if err = applyUpgrade(ctx, tx, 3, "003.sql"); err != nil {
		return err
	}
	if err = applyUpgrade(ctx, tx, 4, "004.sql"); err != nil {
		return err
	}
	if err = applyUpgrade(ctx, tx, 5, "005.sql"); err != nil {
		return err
	}
	if err = applyUpgrade(ctx, tx, 6, "006.sql"); err != nil {
		return err
	}
	if err = applyUpgrade(ctx, tx, 7, "007.sql"); err != nil {
		return err
	}
	if err = applyUpgrade(ctx, tx, 8, "008.sql"); err != nil {
		return err
	}
	if err = applyUpgrade(ctx, tx, 9, "009.sql"); err != nil {
		return err
	}
	if err = applyUpgrade(ctx, tx, 10, "010.sql"); err != nil {
		return err
	}
	if err = applyUpgrade(ctx, tx, 11, "011.sql"); err != nil {
		return err
	}
	if err = applyUpgrade(ctx, tx, 12, "012.sql"); err != nil {
		return err
	}
	if err = applyUpgrade(ctx, tx, 13, "013.sql"); err != nil {
		return err
	}
	if err = applyUpgrade(ctx, tx, 14, "014.sql"); err != nil {
		return err
	}
	if err = applyUpgrade(ctx, tx, 15, "015.sql"); err != nil {
		return err
	}
	if err = applyUpgrade(ctx, tx, 16, "016.sql"); err != nil {
		return err
	}
	if err = applyUpgrade(ctx, tx, 17, "017.sql"); err != nil {
		return err
	}
	files, err := migrations.ReadDir(".")
	if err != nil {
		return err
	}
	for version := 18; version <= len(files); version++ {
		if err = applyUpgrade(ctx, tx, version, fmt.Sprintf("%03d.sql", version)); err != nil {
			return err
		}
	}
	return tx.Commit(ctx)
}
func main() {
	useJSONLogs()
	if len(os.Args) > 1 && os.Args[1] == "operator-backup" {
		if err := runOperatorBackup(os.Args[2:]); err != nil {
			log.Fatal(err)
		}
		return
	}
	if len(os.Args) > 1 && os.Args[1] == "backup-verify" {
		if err := runBackupVerification(); err != nil {
			log.Fatal(err)
		}
		return
	}
	if len(os.Args) > 1 && os.Args[1] == "backup-worker" {
		if err := runBackupWorker(); err != nil {
			log.Fatal(err)
		}
		return
	}
	ctx := context.Background()
	db, err := pgxpool.New(ctx, os.Getenv("DATABASE_URL"))
	if err != nil {
		log.Fatal("Invalid database configuration.")
	}
	defer db.Close()
	if len(os.Args) > 1 && os.Args[1] == "migrate" {
		if err = migrateDatabase(ctx, db); err != nil {
			log.Fatal(err)
		}
		store, err := loadTOTPStorage(os.Getenv("BONFIRE_TOTP_KEY_FILE"), true)
		if err != nil {
			log.Fatal(err)
		}
		if err = store.verifyDatabase(ctx, db, true); err != nil {
			log.Fatal(err)
		}
		return
	}
	if err = checkSettings(os.Getenv, false); err != nil {
		log.Fatal(err)
	}
	if err = db.Ping(ctx); err != nil {
		log.Fatal("Datenbank nicht bereit")
	}
	if err = requireCurrentSchema(ctx, db); err != nil {
		log.Fatal(err)
	}
	if trustedProxies, err = parseTrustedProxies(os.Getenv("BONFIRE_TRUSTED_PROXIES")); err != nil {
		log.Fatal(err)
	}
	// The app owns the authenticator key: it creates the key on its first start
	// and seals any seed still stored in the clear. The backup worker, which
	// migrates the database, never sees the key.
	totp, err := loadTOTPStorage(os.Getenv("BONFIRE_TOTP_KEY_FILE"), true)
	if err != nil {
		log.Fatal(err)
	}
	if err = totp.verifyDatabase(ctx, db, true); err != nil {
		log.Fatal(err)
	}
	// A login transaction may already occupy a normal pool connection. Commit
	// reservations independently so rejected authentications retain their limits.
	limitConfig := db.Config()
	limitConfig.MaxConns = 2
	loginLimits, err := pgxpool.NewWithConfig(ctx, limitConfig)
	if err != nil {
		log.Fatal("Could not initialize login rate limits")
	}
	defer loginLimits.Close()
	// Decision explanations are read only through the dedicated role.
	disclosure, err := pgxpool.NewWithConfig(ctx, disclosurePoolConfig(db.Config(), db.Config().ConnConfig.Password))
	if err != nil {
		log.Fatal("Could not initialize decision disclosure")
	}
	defer disclosure.Close()
	// Everything else keeps working without this role, so report rather than
	// stop; the review endpoint then answers 503.
	pingCtx, cancelPing := context.WithTimeout(ctx, 5*time.Second)
	if err = disclosure.Ping(pingCtx); err != nil {
		log.Print("Decision explanations are unavailable: the bonfire_disclosure database role cannot connect. Run migrate with this version and allow that role in the database authentication.")
	}
	cancelPing()
	a := &app{db: db, loginLimits: loginLimits, disclosure: disclosure, totp: totp, attempts: map[string]int{}, verificationSlots: make(chan struct{}, 8), lockSlots: make(chan struct{}, lockSlotCount(db.Config().MaxConns))}
	mux := http.NewServeMux()
	a.registerBackup(mux)
	a.registerUsers(mux)
	a.registerAccountSecurity(mux)
	a.registerPasskeys(mux)
	a.registerAdminAudit(mux)
	a.registerAppearance(mux)
	mux.HandleFunc("POST /api/donation-reports", route(a.donationReports))
	mux.HandleFunc("POST /api/login", route(a.login))
	mux.HandleFunc("POST /api/logout", route(a.logout))
	mux.HandleFunc("POST /api/mfa", route(a.mfa))
	mux.HandleFunc("POST /api/manage", route(a.manage))
	mux.HandleFunc("GET /api/workplace", route(a.workplace))
	mux.HandleFunc("GET /api/session", route(a.sessionState))
	mux.HandleFunc("POST /api/session", route(a.sessionState))
	mux.HandleFunc("GET /api/events", route(a.events))
	mux.HandleFunc("POST /api/search", route(a.search))
	mux.HandleFunc("GET /api/events/previous", route(a.previousEvent))
	mux.HandleFunc("GET /api/years", route(a.years))
	mux.HandleFunc("POST /api/years", route(a.years))
	mux.HandleFunc("POST /api/years/edit", route(a.editYear))
	mux.HandleFunc("POST /api/years/delete", route(a.deleteYear))
	mux.HandleFunc("GET /api/template-library", route(a.templateLibrary))
	mux.HandleFunc("GET /api/fire-accounts", route(a.fireAccounts))
	mux.HandleFunc("GET /api/wallet-catalog", route(a.walletCatalog))
	mux.HandleFunc("POST /api/wallet-catalog", route(a.walletCatalog))
	mux.HandleFunc("POST /api/events/wallet-batch", route(a.walletBatch))
	mux.HandleFunc("GET /api/events/wallet-links", route(a.walletLinks))
	mux.HandleFunc("POST /api/events/wallet-links", route(a.saveWalletLink))
	mux.HandleFunc("GET /api/events/bookings", route(a.eventBookings))
	mux.HandleFunc("POST /api/events/bookings", route(a.saveEventBookings))
	mux.HandleFunc("POST /api/events/result", route(a.saveEventResult))
	mux.HandleFunc("POST /api/fire-accounts", route(a.fireAccounts))
	mux.HandleFunc("GET /api/year-balances", route(a.yearBalances))
	mux.HandleFunc("POST /api/years/assign", route(a.assignYear))
	mux.HandleFunc("POST /api/events", route(a.events))
	mux.HandleFunc("POST /api/events/edit", route(a.editEvent))
	mux.HandleFunc("POST /api/events/delete", route(a.deleteEvent))
	mux.HandleFunc("GET /api/events/entries", route(a.eventInventory))
	mux.HandleFunc("GET /api/booking-evidence", a.bookingEvidence)
	mux.HandleFunc("GET /api/attachment", a.bookingEvidence)
	mux.HandleFunc("POST /api/events/entries", route(a.changeEventEntry))
	a.registerCapture(mux)
	mux.HandleFunc("POST /api/access", route(a.access))
	mux.HandleFunc("GET /health", route(func(ctx context.Context, w http.ResponseWriter, r *http.Request) (any, error) {
		return "bereit", db.Ping(ctx)
	}))
	web, err := newStaticFiles("dist")
	if err != nil {
		log.Fatalf("Web files: %v", err)
	}
	mux.Handle("GET /", web)
	protected := http.NewCrossOriginProtection().Handler(mux)
	server := &http.Server{Addr: ":8080", ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 45 * time.Second, WriteTimeout: 60 * time.Second, IdleTimeout: 90 * time.Second, Handler: observe(frontDoor(protected))}
	stopping, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	go a.maintainSessions(stopping)
	var metricsServer *http.Server
	if address := os.Getenv("BONFIRE_METRICS_ADDRESS"); address != "" {
		listener, err := net.Listen("tcp", address)
		if err != nil {
			log.Fatalf("Metrics listener: %v", err)
		}
		metricsMux := http.NewServeMux()
		metricsMux.HandleFunc("GET /metrics", a.metrics)
		metricsServer = &http.Server{Handler: metricsMux, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 10 * time.Second, WriteTimeout: 10 * time.Second, IdleTimeout: 30 * time.Second}
		go func() {
			if err := metricsServer.Serve(listener); !errors.Is(err, http.ErrServerClosed) {
				log.Printf("Metrics listener: %v", err)
				stop()
			}
		}()
	}
	drained := make(chan struct{})
	go func() {
		<-stopping.Done()
		ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
		defer cancel()
		if metricsServer != nil {
			if err := metricsServer.Close(); err != nil {
				log.Print("Metrics listener shutdown failed")
			}
		}
		if err := server.Shutdown(ctx); err != nil {
			log.Print("HTTP shutdown timed out")
		}
		_ = web.Close()
		close(drained)
	}()
	if err := server.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
	<-drained
}

// frontDoor sets the headers every answer carries. Every API answer, also a
// refusal, a proxied backup or a download, names the release the server runs,
// so a page served from an older copy learns of the update from whichever
// answer comes. The name is percent-encoded: a header is read as Latin-1.
func frontDoor(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "no-referrer")
		// No page uses these devices; passkeys and sharing stay allowed.
		w.Header().Set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=()")
		w.Header().Set("Cross-Origin-Opener-Policy", "same-origin")
		w.Header().Set("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
		if r.URL.Path == "/word-renderer.html" {
			w.Header().Set("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; frame-src 'self' about:; img-src data: blob:; font-src 'self' data:; frame-ancestors 'self'; object-src 'none'; base-uri 'none'; form-action 'none'")
		}
		if strings.HasPrefix(r.URL.Path, "/api/") {
			w.Header().Set("X-Bonfire-Release", url.PathEscape(release()))
		}
		next.ServeHTTP(w, r)
	})
}
