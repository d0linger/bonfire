package main

import (
	"bytes"
	"context"
	"encoding/base32"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
)

const (
	chromeOnWindows  = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36"
	firefoxOnLinux   = "Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0"
	firefoxOnWindows = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:146.0) Gecko/20100101 Firefox/146.0"
	safariOnPhone    = "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1"
)

// from signs in with a browser and returns the cookie of the session it opened.
// Each time it comes from another network, or the limit for one would end the
// test.
func (u *stepAccount) from(agent, password string, headers ...string) (string, error) {
	u.t.Helper()
	r := httptest.NewRequestWithContext(u.t.Context(), http.MethodPost, "/api/login", strings.NewReader("{}"))
	r.RemoteAddr = fmt.Sprintf("[2001:db8:%s:%s::1]:1000", uuid()[:4], uuid()[:4])
	r.SetBasicAuth(u.name, password)
	r.Header.Set("User-Agent", agent)
	for i := 0; i < len(headers); i += 2 {
		r.Header.Set(headers[i], headers[i+1])
	}
	w := httptest.NewRecorder()
	_, err := u.app.login(u.t.Context(), w, r)
	return sessionCookie(w), err
}

func sessionCookie(w *httptest.ResponseRecorder) string {
	res := w.Result()
	res.Body.Close()
	for _, c := range res.Cookies() {
		if c.Name == "bonfire_session" {
			return c.Value
		}
	}
	return ""
}

func (u *stepAccount) mustSignIn(agent string, headers ...string) string {
	u.t.Helper()
	cookie, err := u.from(agent, u.password, headers...)
	if err != nil || cookie == "" {
		u.t.Fatalf("the sign-in failed: %v", err)
	}
	return cookie
}

func (u *stepAccount) refusedFrom(agent, password string, headers ...string) {
	u.t.Helper()
	_, err := u.from(agent, password, headers...)
	wantProblem(u.t, "a refused sign-in", err, problem{code: 401})
}

// signIns is what the account's own page lists, and what it is told there and
// on the overview, asked with one of its sessions.
func (u *stepAccount) signIns(cookie string) (opened, refused []signIns, told *attempts) {
	u.t.Helper()
	before := u.cookie
	u.cookie = cookie
	defer func() { u.cookie = before }()
	ask := func(fn endpoint, path string) map[string]any {
		out, err := u.request(u.t.Context(), fn, path, nil)
		if err != nil {
			u.t.Fatal(err)
		}
		return out.(map[string]any)
	}
	page, overview := ask(u.app.accountSecurity, "/api/account/security"), ask(u.app.workplace, "/api/workplace")
	if !reflect.DeepEqual(page["attempts"], overview["attempts"]) {
		u.t.Fatalf("the page tells %+v, the overview %+v", page["attempts"], overview["attempts"])
	}
	for i, one := range page["signIns"].([]signIns) {
		if i > 0 && one.Last.After(page["signIns"].([]signIns)[i-1].Last) {
			u.t.Fatalf("the latest does not come first: %+v", page["signIns"])
		}
		if one.Refused == "" {
			opened = append(opened, one)
		} else {
			refused = append(refused, one)
		}
	}
	return opened, refused, page["attempts"].(*attempts)
}

// toldOf is how many attempts a session is told about.
func (u *stepAccount) toldOf(cookie string) int {
	u.t.Helper()
	if _, _, told := u.signIns(cookie); told != nil {
		return told.Count
	}
	return 0
}

// A person sees who signed in to their account and who tried to. They are told
// of the attempts until they know of them, but not of their own slips.
func TestSignInsAreSeenByTheirOwner(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	u, other := f.stepAccount(roleWrite), f.stepAccount(roleRead)
	desk := u.mustSignIn(chromeOnWindows)
	opened, refused, told := u.signIns(desk)
	if len(opened) != 1 || opened[0].Browser != "Chrome · Windows" || !opened[0].Current || opened[0].Times != 1 || time.Since(opened[0].First) > time.Minute || len(refused) != 0 || told != nil {
		t.Fatalf("after the first sign-in: %+v, %+v, %+v", opened, refused, told)
	}
	for range 2 {
		u.refusedFrom(firefoxOnLinux, "not the password")
	}
	_, refused, told = u.signIns(desk)
	if told == nil || told.Count != 2 || told.Many || told.Why != "password" || !told.Alike || told.Known != 0 || told.Last.Before(told.First) || !slices.Equal(told.Devices, []string{"Firefox · Linux"}) {
		t.Fatalf("after two attempts: %+v", told)
	}
	if len(refused) != 1 || refused[0].Times != 2 || refused[0].Browser != "Firefox · Linux" || refused[0].Refused != "password" {
		t.Fatalf("the list says: %+v", refused)
	}
	phone := u.mustSignIn(safariOnPhone)
	if opened, _, _ = u.signIns(phone); len(opened) != 2 || opened[0].Browser != "Safari · iOS" || !opened[0].Current || opened[1].Current {
		t.Fatalf("the newest sign-in comes first: %+v", opened)
	}
	// The same device signs in right after a slip. It is listed all the same.
	u.refusedFrom(chromeOnWindows, "not teh password")
	again := u.mustSignIn(chromeOnWindows)
	for _, cookie := range []string{desk, phone, again} {
		if got := u.toldOf(cookie); got != 2 {
			t.Fatalf("with one's own slip %d attempts are told, want 2", got)
		}
	}
	if _, refused, _ = u.signIns(desk); len(refused) != 2 || refused[0].Browser != "Chrome · Windows" {
		t.Fatalf("one's own slip is not listed: %+v", refused)
	}
	// Of a device that was never used before only its own session knows that.
	u.refusedFrom(firefoxOnWindows, "not teh password")
	borrowed := u.mustSignIn(firefoxOnWindows)
	if mine, theirs := u.toldOf(borrowed), u.toldOf(desk); mine != 2 || theirs != 3 {
		t.Fatalf("a slip with a new device: told there %d, elsewhere %d", mine, theirs)
	}
	if _, _, told = u.signIns(desk); !slices.Equal(told.Devices, []string{"Firefox · Windows", "Firefox · Linux"}) {
		t.Fatalf("the devices that tried, the latest first: %q", told.Devices)
	}
	// A device that signs in only later did not slip.
	u.refusedFrom(chromeOnWindows, "not the password")
	f.value("UPDATE sign_ins SET at=at-interval '11 minutes' WHERE id=(SELECT max(id) FROM sign_ins WHERE username=$1) RETURNING username", u.name)
	u.mustSignIn(chromeOnWindows)
	if got := u.toldOf(desk); got != 4 {
		t.Fatalf("an attempt eleven minutes before: %d told, want 4", got)
	}

	// "That was me" ends it for what the page showed, and for this account alone.
	know := func(u *stepAccount, cookie string, until int64) {
		t.Helper()
		before := u.cookie
		u.cookie = cookie
		defer func() { u.cookie = before }()
		f.atomic(a.knowAttempts, "/api/account/sign-ins", map[string]int64{"Until": until})
	}
	_, _, told = u.signIns(desk)
	know(other, other.mustSignIn(chromeOnWindows), told.Until)
	if got := u.toldOf(desk); got != 4 {
		t.Fatalf("another account ended the notice: %d told", got)
	}
	u.refusedFrom(firefoxOnLinux, "not the password")
	know(u, desk, told.Until)
	if got := u.toldOf(desk); got != 1 {
		t.Fatalf("after the notice was read, %d of the later attempts are told, want 1", got)
	}
	if _, err := f.request(t.Context(), a.knowAttempts, "/api/account/sign-ins", map[string]string{"Name": u.name}); err == nil {
		t.Fatal("a request for another account was read")
	}
	// A new password settles what was tried with the old one. The session goes on with a new cookie.
	raw, _ := json.Marshal(accountCommand{Action: "password", Password: u.password, NewPassword: secret()})
	r, w := httptest.NewRequestWithContext(t.Context(), http.MethodPost, "/api/account/security", bytes.NewReader(raw)), httptest.NewRecorder()
	r.AddCookie(&http.Cookie{Name: "bonfire_session", Value: desk})
	if _, err := a.changeAccountSecurity(t.Context(), w, r); err != nil {
		t.Fatal(err)
	}
	if desk = sessionCookie(w); desk == "" {
		t.Fatal("the session ended with the old password")
	}
	if _, refused, told = u.signIns(desk); told != nil || len(refused) == 0 {
		t.Fatalf("after a new password: %+v told, %d listed", told, len(refused))
	}
	// None of it is in the log of changes, which leaves the device out.
	if got := f.value("SELECT count(*)::text FROM audit WHERE entity_type='sign_ins'"); got != "0" {
		t.Fatalf("%s lines of the log name the list", got)
	}
}

// The reason tells whether whoever tried has the password already.
func TestRefusedSignInsSayWhatWasWrong(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	u, late := f.stepAccount(roleWrite), f.stepAccount(roleWrite)
	why := func(u *stepAccount, cookie, want string, known int) {
		t.Helper()
		if _, _, told := u.signIns(cookie); told == nil || told.Why != want || told.Known != known {
			t.Fatalf("told: %+v, want %q and %d that knew the password", told, want, known)
		}
	}
	rows := func(name string) string {
		return f.value("SELECT count(*)::text FROM sign_ins WHERE username=$1 AND refused<>''", name)
	}
	seed := base32.StdEncoding.WithPadding(base32.NoPadding).EncodeToString([]byte("synthetic-sign-in-list"))
	sealed, err := a.totp.seal(u.name, "active", seed)
	if err != nil {
		t.Fatal(err)
	}
	finger := newFingerprint(t)
	u.register(finger)
	f.value("UPDATE users SET otp_secret=$2 WHERE name=$1 RETURNING name", u.name, sealed)
	desk := u.mustSignIn(chromeOnWindows, "X-Bonfire-OTP", syntheticTOTP(seed, time.Now().Unix()/30))
	u.refusedFrom(firefoxOnLinux, "not the password", "X-Bonfire-OTP", "000000")
	why(u, desk, "password", 0)
	// Asking for the second step is no refusal. A wrong code is, sent with the password as older clients do, or after it.
	pending := u.pending()
	if got := rows(u.name); got != "1" {
		t.Fatalf("asking for the second step left %s rows, want 1", got)
	}
	u.refusedFrom(firefoxOnLinux, u.password, "X-Bonfire-OTP", "000000")
	why(u, desk, "code", 1)
	if _, _, told := u.signIns(desk); told.Alike {
		t.Fatal("a wrong password and a wrong code are told as the same")
	}
	_, res, err := u.ask(a.login, "/api/login", pending, "{}", "X-Bonfire-OTP", "000000", "User-Agent", safariOnPhone)
	res.Body.Close()
	wantProblem(t, "a wrong code", err, wrongCode)
	why(u, desk, "code", 2)
	if got := f.value("SELECT browser FROM sign_ins WHERE username=$1 ORDER BY id DESC LIMIT 1", u.name); got != "Safari · iOS" {
		t.Fatalf("the device of a wrong code: %s", got)
	}
	// Signing in right after it with a device used before makes a wrong code one's own slip. Minutes later it may have been
	// somebody who knows the password.
	f.value("INSERT INTO sign_ins(username,at,browser) VALUES($1,now()-interval '1 day','Safari · iOS') RETURNING username", u.name)
	u.mustSignIn(safariOnPhone, "X-Bonfire-OTP", syntheticTOTP(seed, time.Now().Unix()/30+1))
	why(u, desk, "code", 1)
	f.value("UPDATE sign_ins SET at=at-interval '3 minutes' WHERE username=$1 AND refused='code' AND browser='Safari · iOS' RETURNING username", u.name)
	why(u, desk, "code", 2)
	_, err = u.touch(finger, "", map[string]string{"signature": b64([]byte("not its signature"))})
	wantProblem(t, "a passkey with a wrong signature", err, problem{401, "Sign-in with this passkey failed."})
	why(u, desk, "passkey", 2)
	// The time for a second step is over: the password was right.
	session := late.mustSignIn(chromeOnWindows)
	f.secondStep("writers")
	f.value("UPDATE users SET factor_due="+viennaDay+"-1 WHERE name=$1 RETURNING name", late.name)
	_, err = late.from(firefoxOnLinux, late.password)
	wantProblem(t, "a sign-in without the second step", err, stepOverdue)
	why(late, session, "step", 1)

	// A name nobody has leaves nothing, nor does a blocked account or what the syntax check refuses.
	all := func() string { return f.value("SELECT count(*)::text FROM sign_ins") }
	before := all()
	nobody := &stepAccount{transactionFixture: f, name: "nobody-" + uuid()[:8]}
	nobody.refusedFrom(firefoxOnLinux, "any password")
	u.refusedFrom(firefoxOnLinux, strings.Repeat("x", 73))
	f.value("UPDATE users SET active=false WHERE name=$1 RETURNING name", late.name)
	late.refusedFrom(firefoxOnLinux, late.password)
	if after := all(); after != before {
		t.Fatalf("rows nobody can see: %s, want %s", after, before)
	}
	if got := f.value("SELECT count(*)::text FROM audit WHERE action='Anmeldung abgewiesen' AND username=audit_actor_id($1)", late.name); got != "2" {
		t.Fatalf("the log has %s refused sign-ins of the blocked account, want 2", got)
	}
}

// Whoever tries all night takes one line for each day. The list ends after 90
// days, and the first one comes from the log.
func TestSignInListEnds(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	u := f.stepAccount(roleRead)
	desk := u.mustSignIn(chromeOnWindows)
	add := func(at, browser, refused string, times int) {
		t.Helper()
		if _, err := f.owner.Exec(t.Context(), "INSERT INTO sign_ins(username,at,browser,refused) SELECT $1,(("+viennaDay+")::timestamp+$2::interval) AT TIME ZONE 'Europe/Vienna',$3,$4 FROM generate_series(1,$5)", u.name, at, browser, refused, times); err != nil {
			t.Fatal(err)
		}
	}
	// Around midnight in Vienna, which is another day in UTC.
	add("-2 days -1 minutes", "Firefox · Linux", "password", 3)
	add("-2 days 1 minute", "Firefox · Linux", "password", 2)
	add("-2 days 2 minutes", "Firefox · Linux", "code", 1)
	_, refused, told := u.signIns(desk)
	got := ""
	for _, r := range refused {
		got += fmt.Sprintf("%d %s, ", r.Times, r.Refused)
	}
	if got != "1 code, 2 password, 3 password, " || told == nil || told.Count != 6 || told.Many || told.Known != 1 || told.Why != "code" {
		t.Fatalf("by day: %s told %+v", got, told)
	}
	add("-1 days", "Firefox · Linux", "password", 120)
	if _, _, told = u.signIns(desk); told.Count != 100 || !told.Many {
		t.Fatalf("a night of attempts: %+v", told)
	}
	// Several sign-ins of a day with one device are one line, and attempts do not push them off the list.
	add("-3 days 10 hours", "Opera · Linux", "", 4)
	for day := 4; day < 4+listedSignIns+5; day++ {
		add(fmt.Sprintf("-%d days", day), "Firefox · Linux", "password", 1)
	}
	opened, refused, _ := u.signIns(desk)
	if len(opened) != 2 || opened[1].Times != 4 || opened[1].Browser != "Opera · Linux" || opened[1].Current || !opened[0].Current {
		t.Fatalf("the sign-ins by day: %+v", opened)
	}
	if len(refused) != listedSignIns {
		t.Fatalf("%d lines of attempts, want %d", len(refused), listedSignIns)
	}
	f.value("DELETE FROM sign_ins WHERE username=$1 AND browser='Opera · Linux' RETURNING 1::text", u.name)
	add("-100 days", "Firefox · Linux", "password", 1)
	// At noon: with the hour that autumn adds, the midnight of that day is 90 days old before today is over.
	add("-89 days 12 hours", "Opera · Linux", "", 1)
	if err := a.pruneSignIns(t.Context()); err != nil {
		t.Fatal(err)
	}
	if got := f.value("SELECT count(*) FILTER (WHERE browser='Opera · Linux')||' '||count(*) FILTER (WHERE at<now()-interval '90 days') FROM sign_ins WHERE username=$1", u.name); got != "1 0" {
		t.Fatalf("after 90 days: %s", got)
	}

	// What the migration takes over from the log is the same list. Only a session that runs on knows its device.
	v := f.stepAccount(roleRead)
	gone := v.mustSignIn(safariOnPhone)
	v.refusedFrom(firefoxOnLinux, "not the password")
	lasting := v.mustSignIn(chromeOnWindows)
	f.value("DELETE FROM sessions WHERE token=$1 RETURNING username", hash(gone))
	v.signIns(lasting)
	list := func(q interface {
		QueryRow(context.Context, string, ...any) pgx.Row
	}) string {
		t.Helper()
		var list string
		if err := q.QueryRow(t.Context(), "SELECT string_agg(concat_ws('|',at,browser,refused,session),E'\n' ORDER BY id) FROM sign_ins WHERE username=$1", v.name).Scan(&list); err != nil {
			t.Fatal(err)
		}
		return list
	}
	want := strings.Split(list(f.owner), "\n")
	raw, err := os.ReadFile("migrations/079.sql")
	if err != nil {
		t.Fatal(err)
	}
	_, fill, _ := strings.Cut(string(raw), "\nINSERT INTO sign_ins")
	fill, _, found := strings.Cut(fill, ";\n")
	if !found {
		t.Fatal("the migration fills nothing in")
	}
	tx, err := f.owner.Begin(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(t.Context())
	for _, sql := range []string{"DELETE FROM sign_ins", "INSERT INTO sign_ins" + fill} {
		if _, err = tx.Exec(t.Context(), sql); err != nil {
			t.Fatal(err)
		}
	}
	// The time and what was wrong stay; the device of a session that ended, and of every refused attempt, is not known.
	at := func(i int) string { return strings.Split(want[i], "|")[0] }
	want = []string{at(0) + "||", at(1) + "||password", want[2]}
	if got = list(tx); got != strings.Join(want, "\n") {
		t.Fatalf("from the log:\n%s\nwant:\n%s", got, strings.Join(want, "\n"))
	}
	var unseen int
	if err = tx.QueryRow(t.Context(), "SELECT count(*) FROM sign_ins WHERE NOT seen").Scan(&unseen); err != nil || unseen != 0 {
		t.Fatalf("%d attempts of the past would be told, %v", unseen, err)
	}
}
