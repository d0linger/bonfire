package main

import (
	"bytes"
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base32"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"maps"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/go-webauthn/webauthn/protocol"
	"golang.org/x/crypto/bcrypt"
)

// fingerprint is a passkey as a phone or a computer keeps one.
type fingerprint struct {
	key     *ecdsa.PrivateKey
	id      []byte
	handle  []byte
	counter uint32
}

var b64 = base64.RawURLEncoding.EncodeToString

func newFingerprint(t *testing.T) *fingerprint {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	return &fingerprint{key: key, id: []byte(uuid())}
}

// data is what an authenticator says of itself, and once of its key.
func (p *fingerprint) data(t *testing.T, address string, attested bool) []byte {
	t.Helper()
	p.counter++
	about := sha256.Sum256([]byte(address))
	out, flags := about[:], byte(0x05) // somebody was there, and verified
	if attested {
		flags |= 0x40
	}
	out = binary.BigEndian.AppendUint32(append(out, flags), p.counter)
	if !attested {
		return out
	}
	point, err := p.key.PublicKey.Bytes()
	if err != nil {
		t.Fatal(err)
	}
	out = binary.BigEndian.AppendUint16(append(out, make([]byte, 16)...), uint16(len(p.id)))
	out = append(append(out, p.id...), 0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20)
	return append(append(append(out, point[1:33]...), 0x22, 0x58, 0x20), point[33:]...)
}

func (p *fingerprint) answer(t *testing.T, kind string, challenge protocol.URLEncodedBase64, more map[string]string) string {
	t.Helper()
	client, err := json.Marshal(map[string]any{"type": kind, "challenge": challenge.String(), "origin": "http://localhost:8137", "crossOrigin": false})
	if err != nil {
		t.Fatal(err)
	}
	response := map[string]string{"clientDataJSON": b64(client)}
	if kind == "webauthn.create" {
		data := p.data(t, "localhost", true)
		object := append([]byte("\xa3cfmtdnonegattStmt\xa0hauthData\x59"), binary.BigEndian.AppendUint16(nil, uint16(len(data)))...)
		response["attestationObject"] = b64(append(object, data...))
	} else {
		data, said := p.data(t, "localhost", false), sha256.Sum256(client)
		signed := sha256.Sum256(append(slices.Clone(data), said[:]...))
		signature, err := ecdsa.SignASN1(rand.Reader, p.key, signed[:])
		if err != nil {
			t.Fatal(err)
		}
		response["authenticatorData"], response["signature"], response["userHandle"] = b64(data), b64(signature), b64(p.handle)
	}
	for k, v := range more {
		response[k] = v
	}
	raw, err := json.Marshal(map[string]any{"id": b64(p.id), "rawId": b64(p.id), "type": "public-key", "response": response})
	if err != nil {
		t.Fatal(err)
	}
	return string(raw)
}

// stepAccount is an account that signs in as a page does.
type stepAccount struct {
	*transactionFixture
	name, password string
}

func (f *transactionFixture) stepAccount(role string) *stepAccount {
	f.t.Helper()
	u := &stepAccount{transactionFixture: f, name: "step-" + uuid()[:13], password: secret()}
	digest, err := bcrypt.GenerateFromPassword([]byte(u.password), bcrypt.MinCost)
	if err != nil {
		f.t.Fatal(err)
	}
	f.value("INSERT INTO users(name,password,role) VALUES($1,$2,$3) RETURNING name", u.name, string(digest), role)
	return u
}

// ask sends a request the way the page does before it is signed in.
func (u *stepAccount) ask(fn endpoint, path, authorization, body string, headers ...string) (any, *http.Response, error) {
	u.t.Helper()
	r := httptest.NewRequestWithContext(u.t.Context(), http.MethodPost, path, strings.NewReader(body))
	r.RemoteAddr = "192.0.2.91:1000"
	r.Header.Set("Content-Type", "application/json")
	if authorization == "" {
		r.SetBasicAuth(u.name, u.password)
	} else {
		r.Header.Set("Authorization", authorization)
	}
	for i := 0; i < len(headers); i += 2 {
		if headers[i] == "Cookie" {
			r.AddCookie(&http.Cookie{Name: "bonfire_passkey_login", Value: headers[i+1]})
			continue
		}
		r.Header.Set(headers[i], headers[i+1])
	}
	w := httptest.NewRecorder()
	out, err := fn(u.t.Context(), w, r)
	return out, w.Result(), err
}

// signIn is the first step: it returns the role, or the challenge for the second one.
func (u *stepAccount) signIn() (any, error) {
	u.t.Helper()
	out, res, err := u.ask(u.app.login, "/api/login", "", "{}", "X-Bonfire-Login", "staged")
	res.Body.Close()
	return out, err
}

func (u *stepAccount) pending() string {
	u.t.Helper()
	out, err := u.signIn()
	answer, staged := out.(map[string]any)
	if err != nil || !staged {
		u.t.Fatalf("the password alone was enough: %v, %v", out, err)
	}
	return "Bonfire-Challenge " + answer["challenge"].(string)
}

// touch confirms a sign-in with a passkey; authorization is empty without a password.
func (u *stepAccount) touch(p *fingerprint, authorization string, more map[string]string) (any, error) {
	u.t.Helper()
	if authorization == "" {
		authorization = "none"
	}
	out, res, err := u.ask(u.app.beginPasskeyLogin, "/api/passkey/login/begin", authorization, "{}")
	res.Body.Close()
	if err != nil {
		return nil, err
	}
	options := out.(*protocol.CredentialAssertion).Response
	if authorization != "none" && !slices.ContainsFunc(options.AllowedCredentials, func(c protocol.CredentialDescriptor) bool { return len(c.CredentialID) > 0 }) {
		u.t.Fatal("the browser is not told whose passkeys to ask for")
	}
	out, res, err = u.ask(u.app.finishPasskeyLogin, "/api/passkey/login/finish", authorization, p.answer(u.t, "webauthn.get", options.Challenge, more), "Cookie", res.Cookies()[0].Value)
	res.Body.Close()
	return out, err
}

// inside runs what the account does while signed in.
func (u *stepAccount) inside(do func()) {
	u.t.Helper()
	before, cookie := u.cookie, secret()
	u.value("INSERT INTO sessions(token,username,expires) VALUES($1,$2,now()+interval '1 hour') RETURNING username", hash(cookie), u.name)
	u.cookie = cookie
	defer func() { u.cookie = before }()
	do()
}

// register sets a passkey up and returns the recovery codes that came with it.
func (u *stepAccount) register(p *fingerprint) (codes []string) {
	u.t.Helper()
	u.inside(func() {
		p.handle = u.handle()
		cookies := []*http.Cookie{{Name: "bonfire_session", Value: u.cookie}}
		call := func(fn endpoint, step, body string) any {
			r := httptest.NewRequestWithContext(u.t.Context(), http.MethodPost, "/api/account/passkeys/register/"+step, strings.NewReader(body))
			for _, c := range cookies {
				r.AddCookie(c)
			}
			w := httptest.NewRecorder()
			out, err := fn(u.t.Context(), w, r)
			if err != nil {
				u.t.Fatalf("%s: %v", step, err)
			}
			cookies = append(cookies, w.Result().Cookies()...)
			return out
		}
		raw, _ := json.Marshal(map[string]string{"Name": "Synthetic phone", "Password": u.password})
		options := call(u.app.beginPasskeyRegistration, "begin", string(raw)).(*protocol.CredentialCreation).Response
		if answer, named := call(u.app.finishPasskeyRegistration, "finish", p.answer(u.t, "webauthn.create", options.Challenge, nil)).(map[string]any); named {
			codes = answer["codes"].([]string)
		}
	})
	return codes
}

func (u *stepAccount) handle() []byte {
	u.t.Helper()
	var handle []byte
	if err := u.owner.QueryRow(u.t.Context(), "SELECT uuid_send(passkey_handle) FROM users WHERE name=$1", u.name).Scan(&handle); err != nil {
		u.t.Fatal(err)
	}
	return handle
}

// left is how many days the account still has without a second step.
func (u *stepAccount) left() string {
	u.t.Helper()
	return u.value("SELECT coalesce((factor_due-"+viennaDay+")::text,'none') FROM users WHERE name=$1", u.name)
}

func (u *stepAccount) told() (step *missingStep) {
	u.t.Helper()
	u.inside(func() {
		out, err := u.request(u.t.Context(), u.app.workplace, "/api/workplace", nil)
		if err != nil {
			u.t.Fatal(err)
		}
		step = out.(map[string]any)["step"].(*missingStep)
	})
	return step
}

func wantProblem(t *testing.T, what string, err error, want problem) {
	t.Helper()
	var p problem
	if !errors.As(err, &p) || p.code != want.code || want.message != "" && p.message != want.message {
		t.Fatalf("%s: got %v, want %d %s", what, err, want.code, want.message)
	}
}

// secondStep sets the rule for a test, with the accounts ticked for "chosen", and
// takes it back after it: the tests share one database.
func (f *transactionFixture) secondStep(rule string, accounts ...string) {
	f.t.Helper()
	f.t.Cleanup(func() {
		for _, sql := range []string{"UPDATE session_policy SET second_step='voluntary'", "UPDATE users SET factor_due=NULL,factor_chosen=false"} {
			if _, err := f.owner.Exec(context.Background(), sql); err != nil {
				f.t.Error(err)
			}
		}
	})
	f.atomic(f.app.changeSecondStep, "/api/admin/second-step", secondStepChange{SecondStep: rule, Accounts: accounts, Was: f.chosen(), CurrentPassword: os.Getenv("BONFIRE_ADMIN_PASSWORD")})
}

// chosen are the accounts ticked now, as the page reads them.
func (f *transactionFixture) chosen() (ticked []string) {
	f.t.Helper()
	out, err := f.request(f.t.Context(), f.app.adminUsers, "/api/admin/users", nil)
	if err != nil {
		f.t.Fatal(err)
	}
	for _, u := range out.(map[string]any)["users"].([]accountSummary) {
		if u.Chosen {
			ticked = append(ticked, u.ID)
		}
	}
	return ticked
}

// Who needs a second step gets 14 days for it, counted from the first sign-in that
// asks for one. Then the password alone opens nothing any more, until an
// administrator gives more time.
func TestSecondStepIsRequired(t *testing.T) {
	f := newTxFixture(t)
	a, admin := f.app, os.Getenv("BONFIRE_ADMIN_PASSWORD")
	writer, reader := f.stepAccount(roleWrite), f.stepAccount(roleRead)
	change := func(rule, password string) secondStepChange {
		return secondStepChange{SecondStep: rule, CurrentPassword: password}
	}
	f.refused(422, "Choose who needs a second step.", a.changeSecondStep, "/api/admin/second-step", change("everyone", admin))
	f.refused(403, "Check your current password.", a.changeSecondStep, "/api/admin/second-step", change("writers", "not the password"))
	writer.inside(func() {
		f.refused(403, "Administrator access", a.changeSecondStep, "/api/admin/second-step", change("writers", writer.password))
	})
	signsIn := func(u *stepAccount, days string) {
		t.Helper()
		if out, err := u.signIn(); err != nil || u.left() != days {
			t.Fatalf("%s signs in with its password: %v, %v, days left: %s", u.name, out, err, u.left())
		}
	}
	signsIn(writer, "none")

	f.secondStep("admins")
	signsIn(writer, "none")
	f.secondStep("writers")
	log, err := f.request(t.Context(), a.adminAudit, "/api/admin/audit?q=Second+step+at+sign-in", nil)
	if err != nil {
		t.Fatal(err)
	}
	if lines := log.(map[string]any)["rows"].([]auditEntry); len(lines) < 2 || lines[0].Action != "Second step at sign-in for everyone who books" || lines[1].Action != "Second step at sign-in for administrators" {
		t.Fatalf("the log says: %+v", lines)
	}
	if step := writer.told(); step == nil || step.Due != "" {
		t.Fatalf("before the next sign-in the account is told: %+v", step)
	}
	signsIn(reader, "none")
	signsIn(writer, "14")
	if step := writer.told(); step == nil || step.Due == "" || step.Over || reader.told() != nil {
		t.Fatalf("the account is told: %+v", step)
	}
	// The days are counted once.
	f.value("UPDATE users SET factor_due=factor_due-14 WHERE name=$1 RETURNING name", writer.name)
	signsIn(writer, "0")

	listed := func() accountSummary {
		t.Helper()
		out, err := f.request(t.Context(), a.adminUsers, "/api/admin/users", nil)
		if err != nil {
			t.Fatal(err)
		}
		answer := out.(map[string]any)
		users := answer["users"].([]accountSummary)
		at := slices.IndexFunc(users, func(u accountSummary) bool { return u.ID == writer.name })
		if answer["secondStep"] != "writers" || at < 0 {
			t.Fatalf("the list says %v, account %d", answer["secondStep"], at)
		}
		return users[at]
	}
	if got := listed(); got.Ready || got.Due == "" {
		t.Fatalf("the administrator sees: %+v", got)
	}

	// Its time over, neither the sign-in nor a request with the password gets through.
	f.value("UPDATE users SET factor_due=factor_due-1 WHERE name=$1 RETURNING name", writer.name)
	if step := writer.told(); step == nil || !step.Over {
		t.Fatalf("after its last day an open session is told: %+v", step)
	}
	denied := func() string {
		return f.value("SELECT count(*)::text FROM audit WHERE action='Anmeldung abgewiesen' AND username=audit_actor_id($1)", writer.name)
	}
	before := denied()
	_, err = writer.signIn()
	wantProblem(t, "a sign-in after the end", err, stepOverdue)
	if denied() == before {
		t.Fatal("the refused sign-in is not in the log")
	}
	_, res, err := writer.ask(a.events, "/api/events", "", "{}")
	res.Body.Close()
	wantProblem(t, "a request after the end", err, stepOverdue)

	edit := func(action string) changeAccount {
		return changeAccount{Action: action, ID: writer.name, Version: listed().Version, Reason: "Synthetic delay", CurrentPassword: admin}
	}
	// Ending its sessions takes no password, and gives no time.
	f.atomic(a.editAdminUser, "/api/admin/users", edit("sessions"))
	_, err = writer.signIn()
	wantProblem(t, "a sign-in after its sessions were ended", err, stepOverdue)
	f.atomic(a.editAdminUser, "/api/admin/users", edit("factor-time"))
	signsIn(writer, "14")
	needless := edit("factor-time")
	needless.ID = reader.name
	if err = f.owner.QueryRow(t.Context(), "SELECT account_revision FROM users WHERE name=$1", reader.name).Scan(&needless.Version); err != nil {
		t.Fatal(err)
	}
	f.refused(422, "This account needs no more time", a.editAdminUser, "/api/admin/users", needless)
	// The command at the server is the last way back in.
	f.value("UPDATE users SET factor_due="+viennaDay+"-1 WHERE name=$1 RETURNING name", writer.name)
	if err = resetAccount(t.Context(), f.owner, writer.name, "adler-1234-birke-dachs", time.Now().Add(oneTimeLife)); err != nil || writer.left() != "none" {
		t.Fatalf("after a reset at the server: %v, %s", err, writer.left())
	}
	// Taken back, the rule leaves nobody with an end.
	signsIn(f.stepAccount(roleAdmin), "14")
	f.secondStep("voluntary")
	if got := f.value("SELECT count(*)::text FROM users WHERE factor_due IS NOT NULL"); got != "0" {
		t.Fatalf("%s accounts still have an end", got)
	}
}

// An administrator ticks the accounts that need a second step, whatever their role.
// Whoever stays ticked keeps the days that run, and the log names each account.
func TestSecondStepForChosenUsers(t *testing.T) {
	f := newTxFixture(t)
	a, admin := f.app, os.Getenv("BONFIRE_ADMIN_PASSWORD")
	writer, reader, late := f.stepAccount(roleWrite), f.stepAccount(roleRead), f.stepAccount(roleWrite)
	change := func(accounts, was []string) secondStepChange {
		return secondStepChange{SecondStep: "chosen", Accounts: accounts, Was: was, CurrentPassword: admin}
	}
	signsIn := func(u *stepAccount, days string) {
		t.Helper()
		if out, err := u.signIn(); err != nil || u.left() != days {
			t.Fatalf("%s signs in with its password: %v, %v, days left: %s", u.name, out, err, u.left())
		}
	}
	// The log's newest lines: who was ticked and who no longer is, by account.
	logged := func(many int) map[string]string {
		t.Helper()
		out, err := f.request(t.Context(), a.adminAudit, "/api/admin/audit?q=Second+step+at+sign-in", nil)
		if err != nil {
			t.Fatal(err)
		}
		said := map[string]string{}
		for _, line := range out.(map[string]any)["rows"].([]auditEntry)[:many] {
			said[line.Subject] = line.Action
		}
		return said
	}
	f.refused(422, "Tick at least one user.", a.changeSecondStep, "/api/admin/second-step", change(nil, nil))
	usersChanged := "The users changed meanwhile. Open this page again."
	f.refused(409, usersChanged, a.changeSecondStep, "/api/admin/second-step", change([]string{writer.name, "nobody-" + uuid()}, nil))
	if rule := f.value("SELECT coalesce((SELECT second_step FROM session_policy),'voluntary')"); rule != "voluntary" || f.chosen() != nil {
		t.Fatalf("a refused choice left the rule %s with %v", rule, f.chosen())
	}

	f.secondStep("chosen", writer.name, reader.name, reader.name)
	required, freed := "Second step at sign-in required", "Second step at sign-in no longer required"
	if said, want := logged(3), map[string]string{"": "Second step at sign-in for chosen users", writer.name: required, reader.name: required}; !maps.Equal(said, want) {
		t.Fatalf("the log says %v, not %v", said, want)
	}
	if step := reader.told(); step == nil || step.Due != "" || late.told() != nil {
		t.Fatalf("before the next sign-in the account is told: %+v", step)
	}
	signsIn(writer, "14")
	signsIn(reader, "14")
	signsIn(late, "none")
	f.value("UPDATE users SET factor_due=factor_due-3 WHERE name=$1 RETURNING name", reader.name)

	// Other accounts under the same rule: the days of those that stay go on. The
	// log keeps nobody's sign-in name, and shows the one the account has now.
	f.secondStep("chosen", reader.name, late.name)
	f.value("UPDATE users SET display_name='Invented name' WHERE name=$1 RETURNING name", late.name)
	label := "Invented name (" + late.name + ")"
	if said, want := logged(2), map[string]string{writer.name: freed, label: required}; !maps.Equal(said, want) {
		t.Fatalf("the log says %v, not %v", said, want)
	}
	if kept := f.value("SELECT count(*)::text FROM audit WHERE subject=ANY($1)", []string{writer.name, reader.name, late.name}); kept != "0" {
		t.Fatalf("%s entries of the log keep the sign-in name of an account", kept)
	}
	signsIn(writer, "none")
	signsIn(reader, "11")
	signsIn(late, "14")
	// A page that still shows the first choice would take the later one back unseen.
	f.refused(409, usersChanged, a.changeSecondStep, "/api/admin/second-step", change([]string{writer.name}, []string{writer.name, reader.name}))
	// What is chosen already starts nothing anew, and leaves no line in the log.
	lines := f.value("SELECT count(*)::text FROM audit")
	f.secondStep("chosen", late.name, reader.name)
	if got := f.value("SELECT count(*)::text FROM audit"); got != lines || reader.left() != "11" {
		t.Fatalf("the same choice again: %s lines after %s, days left: %s", got, lines, reader.left())
	}
	f.value("UPDATE users SET factor_due="+viennaDay+"-1 WHERE name=$1 RETURNING name", reader.name)
	_, err := reader.signIn()
	wantProblem(t, "a sign-in after the end", err, stepOverdue)

	// A deleted account leaves the list, and no other rule keeps a tick.
	var version int64
	if err = f.owner.QueryRow(t.Context(), "SELECT account_revision FROM users WHERE name=$1", late.name).Scan(&version); err != nil {
		t.Fatal(err)
	}
	f.atomic(a.editAdminUser, "/api/admin/users", changeAccount{Action: "delete", ID: late.name, Version: version, Reason: "Synthetic farewell", CurrentPassword: admin})
	if got := f.chosen(); !slices.Equal(got, []string{reader.name}) {
		t.Fatalf("after one was deleted, %v are ticked", got)
	}
	f.secondStep("admins")
	if got := f.value("SELECT count(*)::text FROM users WHERE factor_chosen OR factor_due IS NOT NULL"); got != "0" {
		t.Fatalf("%s accounts still have a tick or an end", got)
	}
	signsIn(reader, "none")
}

// A passkey, a code of the app or a recovery code confirms a password. The last way
// stays while one is required.
func TestSecondStepConfirmsTheSignIn(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	u, other, phone, foreign := f.stepAccount(roleWrite), f.stepAccount(roleWrite), newFingerprint(t), newFingerprint(t)
	// Of its own accord a passkey is a shortcut: it brings no codes, and the password alone goes on.
	if codes := u.register(phone); codes != nil {
		t.Fatalf("codes nobody asks for: %v", codes)
	}
	if out, err := u.signIn(); err != nil || out != roleWrite {
		t.Fatalf("a voluntary passkey: %v, %v", out, err)
	}
	f.secondStep("writers")
	if out, err := other.signIn(); err != nil || out != roleWrite {
		t.Fatalf("within its time: %v, %v", out, err)
	}
	codes := other.register(foreign)
	if len(codes) != 8 || other.left() != "none" || other.told() != nil {
		t.Fatalf("the first second step: %d codes, days left %s", len(codes), other.left())
	}
	if again := other.register(newFingerprint(t)); again != nil {
		t.Fatal("a further passkey replaced the codes")
	}

	_, _, err := u.ask(a.events, "/api/events", "", "{}")
	wantProblem(t, "a request with the password alone", err, factorRequired)
	out, err := u.signIn()
	if answer, staged := out.(map[string]any); err != nil || !staged || answer["passkey"] != true || answer["code"] != false || answer["recovery"] != false {
		t.Fatalf("the page is told: %v, %v", out, err)
	}
	sessions := func(u *stepAccount) string {
		return f.value("SELECT count(*)::text FROM sessions WHERE username=$1", u.name)
	}
	challenges := func() string {
		return f.value("SELECT count(*)::text FROM login_challenges WHERE username=$1", u.name)
	}
	before, others := sessions(u), sessions(other)
	denied := problem{401, "Sign-in with this passkey failed."}
	_, err = u.touch(foreign, u.pending(), nil)
	wantProblem(t, "the passkey of another account", err, denied)
	_, err = u.touch(phone, u.pending(), map[string]string{"userHandle": b64(other.handle())})
	wantProblem(t, "a passkey that names another account", err, denied)
	_, err = u.touch(phone, "Bonfire-Challenge "+secret(), nil)
	wantProblem(t, "a sign-in that never was", err, pendingLoginExpired)
	late := u.pending()
	f.value("UPDATE login_challenges SET expires=now()-interval '1 second' WHERE token=$1 RETURNING username", hash(strings.TrimPrefix(late, "Bonfire-Challenge ")))
	_, err = u.touch(phone, late, nil)
	wantProblem(t, "a sign-in that took too long", err, pendingLoginExpired)
	if sessions(u) != before || sessions(other) != others {
		t.Fatalf("a refused second step opened a session: %s, %s", sessions(u), sessions(other))
	}
	// A browser that asked for the passkeys of one account may leave out whose they are.
	f.value("WITH gone AS (DELETE FROM login_challenges WHERE username=$1 RETURNING 1) SELECT count(*)::text FROM gone", u.name)
	for _, says := range []map[string]string{nil, {"userHandle": ""}} {
		if out, err = u.touch(phone, u.pending(), says); err != nil || out != roleWrite || challenges() != "0" {
			t.Fatalf("the passkey as the second step: %v, %v, %s sign-ins open", out, err, challenges())
		}
	}
	// Without a password it signs in as before, and has to say whose it is.
	if out, err = u.touch(phone, "", nil); err != nil || out != roleWrite {
		t.Fatalf("the passkey alone: %v, %v", out, err)
	}
	_, err = u.touch(phone, "", map[string]string{"userHandle": ""})
	wantProblem(t, "a passkey alone that does not say whose it is", err, denied)

	// A recovery code confirms once, also where there is no app.
	confirm := func(u *stepAccount, code string) error {
		t.Helper()
		_, res, err := u.ask(a.login, "/api/login", u.pending(), "{}", "X-Bonfire-OTP", code)
		res.Body.Close()
		return err
	}
	wrong := problem{401, "The code is invalid or has already been used."}
	wantProblem(t, "a code nobody was given", confirm(other, "0000000000000000"), wrong)
	if err = confirm(other, codes[0]); err != nil {
		t.Fatalf("a recovery code: %v", err)
	}
	wantProblem(t, "the same code again", confirm(other, codes[0]), wrong)

	// The last way stays, the codes with it.
	remove := func(u *stepAccount) (any, error) {
		t.Helper()
		id := f.value("SELECT id::text FROM passkeys WHERE username=$1 ORDER BY created_at LIMIT 1", u.name)
		return f.request(t.Context(), a.removePasskey, "/api/account/passkeys/remove", map[string]string{"ID": id, "Password": u.password})
	}
	own := func(u *stepAccount) string {
		return f.value("SELECT concat_ws(' ',(SELECT count(*) FROM passkeys WHERE username=u.name),(SELECT count(*) FROM recovery_codes WHERE username=u.name),otp_secret IS NOT NULL) FROM users u WHERE name=$1", u.name)
	}
	keeps := problem{409, "This account needs a second step at sign-in. Set up another one before you remove this one."}
	other.inside(func() {
		if _, err = remove(other); err != nil || own(other) != "1 7 f" {
			t.Fatalf("one of two passkeys: %v, %s", err, own(other))
		}
		_, err = remove(other)
		wantProblem(t, "the last passkey", err, keeps)
		// With an app beside it, either may go.
		security := func(q accountCommand) (any, error) {
			return f.request(t.Context(), a.changeAccountSecurity, "/api/account/security", q)
		}
		setup, err := security(accountCommand{Action: "mfa-begin", Password: other.password})
		if err != nil {
			t.Fatal(err)
		}
		seed, now := setup.(map[string]string)["secret"], time.Now().Unix()/30
		if _, err = security(accountCommand{Action: "mfa-confirm", Code: syntheticTOTP(seed, now)}); err != nil || own(other) != "1 8 t" {
			t.Fatalf("an app beside the passkey: %v, %s", err, own(other))
		}
		f.value("UPDATE users SET otp_last=-1 WHERE name=$1 RETURNING name", other.name)
		if _, err = security(accountCommand{Action: "mfa-disable", Password: other.password, Code: syntheticTOTP(seed, now)}); err != nil || own(other) != "1 8 f" {
			t.Fatalf("the app gone again: %v, %s", err, own(other))
		}
		if out, err := security(accountCommand{Action: "recovery", Password: other.password}); err != nil || len(out.(map[string]any)["codes"].([]string)) != 8 {
			t.Fatalf("new codes beside a passkey: %v", err)
		}
	})
	// An administrator with a passkey alone confirms a restore as every other change.
	t.Setenv("BONFIRE_BACKUP_SOCKET", filepath.Join(t.TempDir(), "unavailable.sock"))
	f.value("UPDATE users SET role='Admin' WHERE name=$1 RETURNING name", other.name)
	other.inside(func() {
		for password, status := range map[string]int{other.password: http.StatusServiceUnavailable, "not the password": http.StatusForbidden} {
			raw, _ := json.Marshal(map[string]string{"action": "promote", "target": "local", "name": "bonfire-20260101T000000Z-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.dump.enc", "confirmation": "RESTORE", "password": password})
			r := httptest.NewRequest(http.MethodPost, "/api/admin/backup", bytes.NewReader(raw))
			r.AddCookie(&http.Cookie{Name: "bonfire_session", Value: f.cookie})
			w := httptest.NewRecorder()
			a.proxyBackup(w, r)
			if w.Code != status {
				t.Fatalf("confirming a restore: %d %s", w.Code, w.Body)
			}
		}
	})
	// Not required any more, the last one goes, and with it the codes.
	f.secondStep("voluntary")
	other.inside(func() {
		if _, err = remove(other); err != nil || own(other) != "0 0 f" {
			t.Fatalf("the last passkey where none is required: %v, %s", err, own(other))
		}
	})
	// One for another address confirms no sign-in here. It is named as such and may go at any time.
	f.secondStep("admins")
	f.value(`INSERT INTO passkeys(id,username,rp_id,name,credential_id,credential)
		VALUES(gen_random_uuid(),$1,'elsewhere.invalid','Synthetic earlier address',sha256($2::text::bytea),'{}') RETURNING name`, other.name, uuid())
	other.inside(func() {
		out, err := f.request(t.Context(), a.accountPasskeys, "/api/account/passkeys", nil)
		if err != nil || !out.(map[string]any)["items"].([]passkeyItem)[0].Elsewhere {
			t.Fatalf("a passkey for another address: %+v, %v", out, err)
		}
		if _, err = remove(other); err != nil || own(other) != "0 0 f" {
			t.Fatalf("removing it: %v, %s", err, own(other))
		}
	})
}

// Whoever has the app is asked for its code whatever the rule says, and may answer
// with a passkey as well.
func TestAppAsksWhateverTheRuleSays(t *testing.T) {
	f := newTxFixture(t)
	u, phone := f.stepAccount(roleRead), newFingerprint(t)
	u.register(phone)
	seed := base32.StdEncoding.WithPadding(base32.NoPadding).EncodeToString([]byte("synthetic-second-step"))
	sealed, err := f.app.totp.seal(u.name, "active", seed)
	if err != nil {
		t.Fatal(err)
	}
	f.value("UPDATE users SET otp_secret=$2 WHERE name=$1 RETURNING name", u.name, sealed)
	out, err := u.signIn()
	if answer, staged := out.(map[string]any); err != nil || !staged || answer["passkey"] != true || answer["code"] != true {
		t.Fatalf("the page is told: %v, %v", out, err)
	}
	if out, err = u.touch(phone, u.pending(), nil); err != nil || out != roleRead {
		t.Fatalf("the passkey instead of the code: %v, %v", out, err)
	}
	_, res, err := u.ask(f.app.login, "/api/login", u.pending(), "{}", "X-Bonfire-OTP", syntheticTOTP(seed, time.Now().Unix()/30))
	res.Body.Close()
	if err != nil {
		t.Fatalf("the code: %v", err)
	}
}
