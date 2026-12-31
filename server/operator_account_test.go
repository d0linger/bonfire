package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"

	"golang.org/x/crypto/bcrypt"
)

var oneTimeShape = regexp.MustCompile(`^[a-z]{4,8}-[0-9]{4}-[a-z]{4,8}-[a-z]{4,8}$`)

func TestOneTimePassword(t *testing.T) {
	if n := len(slices.Compact(slices.Sorted(slices.Values(oneTimeWords)))); n != 256 || len(oneTimeWords) != n {
		t.Fatalf("%d words, %d of them different", len(oneTimeWords), n)
	}
	seen := map[string]bool{}
	for range 300 {
		password, err := oneTimePassword()
		if err != nil || !oneTimeShape.MatchString(password) {
			t.Fatalf("not easy to type: %q %v", password, err)
		}
		if seen[password] {
			t.Fatalf("given out twice: %s", password)
		}
		seen[password] = true
	}
	for _, word := range oneTimeWords {
		if !oneTimeShape.MatchString(word + "-0000-" + word + "-" + word) {
			t.Fatalf("a word nobody types without a mistake: %q", word)
		}
	}
}

func TestComparableDigest(t *testing.T) {
	now := time.Unix(1_900_000_000, 0)
	for stored, want := range map[string]struct {
		digest string
		ended  bool
	}{
		"$2a$12$plain":            {"$2a$12$plain", false},
		"1900000001:$2a$12$plain": {"$2a$12$plain", false},
		"1900000000:$2a$12$plain": {"$2a$12$plain", true},
		"soon:$2a$12$plain":       {"$2a$12$plain", true},
		":$2a$12$plain":           {"$2a$12$plain", true},
		"":                        {"", false},
	} {
		if digest, ended := comparableDigest(stored, now); string(digest) != want.digest || ended != want.ended {
			t.Errorf("%q: got %q, ended %t", stored, digest, ended)
		}
	}
	digest, err := bcrypt.GenerateFromPassword([]byte("adler-1234-birke-dachs"), bcrypt.MinCost)
	if err != nil {
		t.Fatal(err)
	}
	stored := oneTimeDigest(digest, now.Add(time.Minute))
	if again, ended := comparableDigest(stored, now); ended || bcrypt.CompareHashAndPassword(again, []byte("adler-1234-birke-dachs")) != nil {
		t.Fatal("the one-time password does not match what was stored")
	}
	// What does not know the end in front refuses the password.
	if bcrypt.CompareHashAndPassword([]byte(stored), []byte("adler-1234-birke-dachs")) == nil {
		t.Fatal("the stored value is taken for a digest without an end")
	}
}

// The reset at the server: confirmed by the name, all or nothing, and the
// password it prints leads to choosing a new one and nowhere else.
func TestOperatorResetsAnAccount(t *testing.T) {
	f := newTxFixture(t)
	a, ctx := f.app, t.Context()
	id, login, first := "forgetful-"+uuid()[:8], "forgetful-"+uuid()[:8]+"@example.invalid", secret()
	q := changeAccount{Action: "create", Login: id, Label: "Synthetic treasurer", Role: roleRead, Password: first, CurrentPassword: os.Getenv("BONFIRE_ADMIN_PASSWORD"), Reason: "Synthetic account"}
	if _, err := f.request(ctx, a.editAdminUser, "/api/admin/users", q); err != nil {
		t.Fatal(err)
	}
	f.value("UPDATE users SET login_alias=$2 WHERE name=$1 RETURNING name", id, login)
	ways := func() string {
		return f.value(`SELECT concat_ws(' ',password_change_required,otp_secret IS NOT NULL,otp_last,
			(SELECT count(*) FROM sessions WHERE username=u.name),(SELECT count(*) FROM recovery_codes WHERE username=u.name),
			(SELECT count(*) FROM passkeys WHERE username=u.name),(SELECT count(*) FROM login_challenges WHERE username=u.name),
			(SELECT count(*) FROM mfa_enrollments WHERE username=u.name)) FROM users u WHERE name=$1`, id)
	}
	f.value("UPDATE users SET otp_secret='synthetic',otp_last=5 WHERE name=$1 RETURNING name", id)
	f.value("INSERT INTO sessions(token,username,expires) VALUES($1,$2,now()+interval '1 hour') RETURNING username", hash(secret()), id)
	f.value("INSERT INTO recovery_codes(username,digest) VALUES($1,$2) RETURNING username", id, hash(secret()))
	f.value("INSERT INTO login_challenges(token,username) VALUES($1,$2) RETURNING username", hash(secret()), id)
	f.value(`INSERT INTO passkeys(id,username,rp_id,name,credential_id,credential)
		VALUES(gen_random_uuid(),$1,'localhost','Synthetic key',convert_to(gen_random_uuid()::text,'UTF8'),'{}'::jsonb) RETURNING username`, id)
	if got := ways(); got != "f t 5 1 1 1 1 0" {
		t.Fatalf("fixture: %s", got)
	}

	// The command as it is started at the server, with the database's owner.
	t.Setenv("DATABASE_URL", "postgres://postgres@127.0.0.1:"+os.Getenv("BONFIRE_TEST_PGPORT")+"/bonfire_tx_tests?sslmode=disable")
	t.Setenv("PGPASSWORD", os.Getenv("BONFIRE_TEST_PGPASSWORD"))
	command := func(typed string, args ...string) (string, error) {
		var out bytes.Buffer
		err := runOperatorAccount(args, strings.NewReader(typed), &out)
		return out.String(), err
	}
	f.value("INSERT INTO users(name,password,role,active) VALUES($1,'',$2,false) RETURNING name", "disabled-"+id, roleRead)
	before := f.snapshot()
	for _, tc := range []struct {
		typed string
		args  []string
		says  string
	}{
		{"", nil, "Use operator-account reset <sign-in name>"},
		{"", []string{"reset"}, "Use operator-account reset <sign-in name>"},
		{"", []string{"delete", login}, "Use operator-account reset <sign-in name>"},
		{login + "\n", []string{"reset", "nobody-here"}, `There is no active account "nobody-here". Administrators: `},
		// The internal name of a renamed account is not what it signs in with.
		{id + "\n", []string{"reset", id}, "There is no active account"},
		{"disabled-" + id + "\n", []string{"reset", "disabled-" + id}, "There is no active account"},
		{"", []string{"reset", login}, "Not confirmed. Nothing was changed."},
		{"yes\n", []string{"reset", login}, "Not confirmed. Nothing was changed."},
	} {
		out, err := command(tc.typed, tc.args...)
		if err == nil || !strings.HasPrefix(err.Error(), tc.says) || strings.Contains(out, "One-time password") {
			t.Fatalf("%q with %q: %v, printed %q", tc.args, tc.typed, err, out)
		}
	}
	for name, was := range f.snapshot() {
		if before[name] != was {
			t.Fatalf("a reset that was not confirmed changed %s", name)
		}
	}

	out, err := command(" "+strings.ToUpper(login)+" \r\n", "reset", login)
	if err != nil {
		t.Fatal(err)
	}
	_, rest, _ := strings.Cut(out, "One-time password: ")
	password, _, _ := strings.Cut(rest, "\n")
	if !oneTimeShape.MatchString(password) || !strings.Contains(out, "Valid for 30 minutes") {
		t.Fatalf("the console says: %s", out)
	}
	if got := ways(); got != "t f -1 0 0 0 0 0" {
		t.Fatalf("a way in was left after the reset: %s", got)
	}

	signIn := func(path, password string) (any, error) {
		r := httptest.NewRequestWithContext(ctx, http.MethodPost, path, strings.NewReader("{}"))
		r.RemoteAddr = "192.0.2.77:1000"
		r.SetBasicAuth(login, password)
		r.Header.Set("X-Bonfire-Login", "staged")
		if path == "/api/mfa" {
			return a.mfa(ctx, httptest.NewRecorder(), r)
		}
		return a.login(ctx, httptest.NewRecorder(), r)
	}
	refused := func(when, path, password, says string) {
		t.Helper()
		_, err := signIn(path, password)
		var p problem
		if !errors.As(err, &p) || p.code != 401 || says != "" && p.message != says {
			t.Fatalf("%s: %v", when, err)
		}
	}
	refused("the forgotten password", "/api/login", first, "")
	refused("setting up an authenticator with the one-time password", "/api/mfa", password, "")
	const expired = "The one-time password has expired. Create a new one at the server."
	stored := f.value("SELECT password FROM users WHERE name=$1", id)
	until, digest, _ := strings.Cut(stored, ":")
	f.value("UPDATE users SET password=$2 WHERE name=$1 RETURNING name", id, "1700000000:"+digest)
	refused("a one-time password after its end", "/api/login", password, expired)
	_, err = signIn("/api/login", "adler-0000-adler-adler")
	var other problem
	if !errors.As(err, &other) || other.message == expired {
		t.Fatalf("a wrong password was told that the one-time password ended: %v", err)
	}
	f.value("UPDATE users SET password=$2 WHERE name=$1 RETURNING name", id, stored)
	if end := f.value("SELECT round(extract(epoch FROM to_timestamp($1::bigint)-now())/60)::text", until); end != "30" {
		t.Fatalf("it is good for %s minutes", end)
	}

	// It opens the choice of a new password and no session.
	answer, err := signIn("/api/login", password)
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := json.Marshal(answer)
	var next struct {
		PasswordChange string `json:"passwordChange"`
	}
	if err = json.Unmarshal(raw, &next); err != nil || next.PasswordChange == "" {
		t.Fatalf("no way to a new password: %s", raw)
	}
	if got := f.value("SELECT count(*)::text FROM sessions WHERE username=$1", id); got != "0" {
		t.Fatalf("the one-time password opened %s sessions", got)
	}
	change := map[string]string{"Ticket": next.PasswordChange, "Password": password}
	if _, err = f.request(ctx, a.changeRequiredPassword, "/api/password-change", change); err != fail("Choose a password different from the initial password.") {
		t.Fatalf("the one-time password was kept: %v", err)
	}
	change["Password"] = secret()
	if _, err = f.request(ctx, a.changeRequiredPassword, "/api/password-change", change); err != nil {
		t.Fatal(err)
	}
	refused("the one-time password after a new one was chosen", "/api/login", password, "")
	if _, err = signIn("/api/login", change["Password"]); err != nil {
		t.Fatalf("the new password: %v", err)
	}

	// Everyone is told, by the name the account is known by, and the log names
	// the server; neither holds a password.
	notices := func() []serverReset {
		t.Helper()
		told, err := f.request(ctx, a.workplace, "/api/workplace", nil)
		if err != nil {
			t.Fatal(err)
		}
		return slices.DeleteFunc(told.(map[string]any)["resets"].([]serverReset), func(r serverReset) bool { return r.Account != "Synthetic treasurer ("+login+")" })
	}
	// Reset twice in these days, an account is named once, with the latest time.
	f.value("INSERT INTO audit(username,action,subject,at) VALUES('service/operator',$2,audit_actor_id($1),now()-interval '1 day') RETURNING action", id, resetAction+resetAtServer)
	if mine := notices(); len(mine) != 1 || time.Since(mine[0].At) > time.Minute {
		t.Fatalf("the notice of the reset: %v", mine)
	}
	if got := f.value(`SELECT string_agg(action,' | ' ORDER BY id) FROM audit WHERE username='service/operator' AND subject=audit_actor_id($1) AND entity_type IS NULL AND at>now()-interval '1 hour'`, id); got !=
		"Passwort zurückgesetzt · am Server · Wechsel bei nächster Anmeldung · Zugänge widerrufen · Passkeys entfernt | Zweiter Faktor und Recoverycodes zurückgesetzt" {
		t.Fatalf("the log says: %s", got)
	}
	if got := f.value("SELECT count(*)::text FROM audit WHERE position($1 in to_jsonb(audit)::text)>0 OR position($2 in to_jsonb(audit)::text)>0", password, digest); got != "0" {
		t.Fatalf("%s lines of the log hold the password or its digest", got)
	}
	age := func(hours int) {
		t.Helper()
		f.value("WITH old AS (SELECT set_config('session_replication_role','replica',true)), moved AS (UPDATE audit SET at=at-$2*interval '1 hour' FROM old WHERE username='service/operator' AND subject=audit_actor_id($1) RETURNING id) SELECT count(*)::text FROM moved", id, hours)
	}
	age(15 * 24)
	stays := len(notices())
	// Its lines are sealed with their time: the tests that follow check the log.
	age(-15 * 24)
	if stays > 0 {
		t.Fatal("the notice stays longer than 14 days")
	}
	f.intact("after a reset at the server")
	// Interrupted at any point, the account is as it was.
	f.atomic(func(ctx context.Context, _ http.ResponseWriter, _ *http.Request) (any, error) {
		return true, resetAccount(ctx, a.db, id, password, time.Now().Add(oneTimeLife))
	}, "/operator-account", nil)
}
