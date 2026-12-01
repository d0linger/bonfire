package main

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/json"
	"encoding/pem"
	"fmt"
	"math/big"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
)

func TestDecisionHeadDoesNotStartDisclosure(t *testing.T) {
	mux := http.NewServeMux()
	new(app).registerAdminAudit(mux)
	w := httptest.NewRecorder()
	r := httptest.NewRequest(http.MethodHead, "/api/admin/audit/decision?id=1", nil)
	r.AddCookie(&http.Cookie{Name: "bonfire_session", Value: "synthetic"})
	mux.ServeHTTP(w, r)
	if w.Code != http.StatusMethodNotAllowed || w.Header().Get("Allow") != http.MethodGet || w.Body.Len() != 0 {
		t.Fatalf("HEAD returned %d, Allow=%q, body length %d", w.Code, w.Header().Get("Allow"), w.Body.Len())
	}
}

func TestLongLegacyCronStillRunsButCannotBeSubmitted(t *testing.T) {
	spec := "0 2" + strings.Repeat(" ", 260) + "* * *"
	start := time.Date(2031, 6, 4, 0, 0, 0, 0, time.Local)
	b := backupWorker{state: backupState{Schedules: map[string]backupSchedule{
		"local": {Cron: spec, Since: start},
	}}}
	h := b.health("local", start.Add(3*time.Hour))
	if !h.Enabled || !h.Due || h.Next == nil || !h.Next.Equal(start.Add(2*time.Hour)) {
		t.Fatalf("Previously accepted schedule no longer runs: %+v", h)
	}
	payload, err := json.Marshal(backupCommand{Action: "schedule", Target: "local", Cron: spec, Days: 7})
	if err != nil {
		t.Fatal(err)
	}
	w := httptest.NewRecorder()
	b.command(w, httptest.NewRequest(http.MethodPost, "/command", strings.NewReader(string(payload))))
	if w.Code != http.StatusUnprocessableEntity || b.state.Schedules["local"].Since != start {
		t.Fatalf("Overlength command returned %d or modified the saved schedule", w.Code)
	}
}

// The browser (web/evidence.js) checks the same vectors, so both name a
// downloaded receipt identically.
func TestEvidenceFilenameMatchesDetectedType(t *testing.T) {
	raw, err := os.ReadFile("tests/evidence-name-vectors.json")
	if err != nil {
		t.Fatal(err)
	}
	var vectors []struct{ Name, Kind, Want string }
	if err = json.Unmarshal(raw, &vectors); err != nil || len(vectors) < 10 {
		t.Fatalf("evidence name vectors: %d, %v", len(vectors), err)
	}
	for _, tc := range vectors {
		tc := struct{ name, kind, want string }{tc.Name, tc.Kind, tc.Want}
		if got := evidenceFilename(tc.name, tc.kind); got != tc.want {
			t.Errorf("evidenceFilename(%q, %s) = %q, want %q", tc.name, tc.kind, got, tc.want)
		}
	}
}

func TestJournalActorsMapToLegacyIdentities(t *testing.T) {
	if storedJournalActor("Operator") != "legacy/Operator" || storedJournalActor("System") != "legacy/System" || storedJournalActor("service/system") != "service/system" {
		t.Fatal("journal actors are not mapped to their legacy identities")
	}
}

// writeSyntheticPEM writes a self-signed certificate and its key that pgx can
// load, as a CA or as a client certificate pair.
func writeSyntheticPEM(t *testing.T, dir, certName, keyName string) (string, string) {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	template := &x509.Certificate{SerialNumber: big.NewInt(1), Subject: pkix.Name{CommonName: "synthetic"},
		NotBefore: time.Now().Add(-time.Hour), NotAfter: time.Now().Add(time.Hour), IsCA: true,
		BasicConstraintsValid: true, KeyUsage: x509.KeyUsageCertSign | x509.KeyUsageDigitalSignature}
	der, err := x509.CreateCertificate(rand.Reader, template, template, &key.PublicKey, key)
	if err != nil {
		t.Fatal(err)
	}
	keyDER, err := x509.MarshalECPrivateKey(key)
	if err != nil {
		t.Fatal(err)
	}
	certPath, keyPath := filepath.Join(dir, certName), filepath.Join(dir, keyName)
	if err = os.WriteFile(certPath, pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}), 0o600); err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(keyPath, pem.EncodeToMemory(&pem.Block{Type: "EC PRIVATE KEY", Bytes: keyDER}), 0o600); err != nil {
		t.Fatal(err)
	}
	return filepath.ToSlash(certPath), filepath.ToSlash(keyPath)
}

// isolateBackupTLS clears every variable backupClientTLS or pgx reads for
// TLS, so an operator's own PG* or BONFIRE_BACKUP_PGSSLMODE settings cannot
// change a test, and returns an empty default certificate directory.
func isolateBackupTLS(t *testing.T) string {
	t.Helper()
	for _, name := range append([]string{"PGSSLMODE", "PGSSLROOTCERT", "PGSSLCERT", "PGSSLKEY", "PGHOST", "PGPORT", "BONFIRE_BACKUP_PGSSLMODE", "SSL_CERT_FILE", "SSL_CERT_DIR"}, backupRefusedEnv...) {
		t.Setenv(name, "") // restores the operator's value after the test
		os.Unsetenv(name)  // pgx treats an empty PGSSLCERTMODE as set
	}
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
	t.Setenv("APPDATA", home)
	return clientCertDir()
}

func backupEnvValue(env []string, name string) string {
	for _, v := range env {
		if value, ok := strings.CutPrefix(v, name+"="); ok {
			return value
		}
	}
	return ""
}

// backupTLSFor parses databaseURL with pgx under the current environment, as
// the worker does, and returns what the backup tools would receive.
func backupTLSFor(t *testing.T, databaseURL, certDir string, getenv func(string) string) ([]string, error) {
	t.Helper()
	cfg, err := pgx.ParseConfig(databaseURL)
	if err != nil {
		t.Fatalf("pgx refused %s: %v", databaseURL, err)
	}
	return backupClientTLS(cfg, databaseURL, certDir, getenv)
}

// Every combination pgx accepts gives the backup tools exactly the mode pgx
// resolved, the same certificate files, and no room for libpq defaults.
func TestBackupToolsMatchPgxPolicy(t *testing.T) {
	files := t.TempDir()
	ca, _ := writeSyntheticPEM(t, files, "ca.pem", "ca.key")
	cert, key := writeSyntheticPEM(t, files, "client.pem", "client.key")
	certDir := isolateBackupTLS(t)
	checked := 0
	for _, query := range []string{"", "sslmode=disable", "sslmode=allow", "sslmode=prefer", "sslmode=require", "sslmode=verify-ca", "sslmode=verify-full", "ssl=true"} {
		for _, root := range []string{"", ca, "system"} {
			for _, client := range [][2]string{{"", ""}, {cert, key}} {
				for _, envMode := range []string{"", "verify-ca"} {
					t.Setenv("PGSSLROOTCERT", root)
					t.Setenv("PGSSLCERT", client[0])
					t.Setenv("PGSSLKEY", client[1])
					t.Setenv("PGSSLMODE", envMode)
					url := "postgres://u@db.example/x?" + query
					cfg, err := pgx.ParseConfig(url)
					if err != nil {
						continue // pgx refuses it, so the worker does not start either
					}
					want := pgxTLSMode(cfg)
					desc := fmt.Sprintf("%s root=%q client=%t PGSSLMODE=%q", url, root, client[0] != "", envMode)
					env, err := backupClientTLS(cfg, url, certDir, os.Getenv)
					if want == "verify-ca" && root == "" {
						if err == nil {
							t.Errorf("%s: verify-ca without a named root was accepted: %q", desc, env)
						}
						continue
					}
					if err != nil {
						t.Errorf("%s: refused: %v", desc, err)
						continue
					}
					checked++
					if got := backupEnvValue(env, "PGSSLMODE"); got != want {
						t.Errorf("%s: tools use %s, pgx %s", desc, got, want)
					}
					if want == "disable" {
						if len(env) != 1 {
							t.Errorf("%s: TLS inputs passed with sslmode=disable: %q", desc, env)
						}
						continue
					}
					wantRoot := root
					switch {
					case want == "allow" || want == "prefer" || want == "require" && root == "":
						wantRoot = libpqNoFile
					case want == "verify-full" && root == "":
						wantRoot = "system"
					}
					if got := backupEnvValue(env, "PGSSLROOTCERT"); got != wantRoot {
						t.Errorf("%s: root %q, want %q", desc, got, wantRoot)
					}
					if client[0] != "" && (backupEnvValue(env, "PGSSLCERT") != cert || backupEnvValue(env, "PGSSLKEY") != key) {
						t.Errorf("%s: client pair not passed on: %q", desc, env)
					}
					if client[0] == "" && backupEnvValue(env, "PGSSLCERTMODE") != "disable" {
						t.Errorf("%s: libpq could load a default client certificate: %q", desc, env)
					}
				}
			}
		}
	}
	if checked < 50 {
		t.Fatalf("only %d combinations reached the comparison", checked)
	}
	for _, name := range []string{"PGSSLROOTCERT", "PGSSLCERT", "PGSSLKEY", "PGSSLMODE"} {
		t.Setenv(name, "")
	}
	// Fixed expectations, independent of pgxTLSMode, for URL and environment
	// combinations: an explicit URL mode wins over PGSSLMODE, a named root
	// makes require verify the CA, and sslrootcert=system forces verify-full.
	for _, tc := range []struct{ query, envMode, root, mode, toolRoot string }{
		{"sslmode=require", "verify-ca", "", "require", libpqNoFile},
		{"", "verify-full", "", "verify-full", "system"},
		{"", "", "", "prefer", libpqNoFile},
		{"sslmode=prefer", "", ca, "prefer", libpqNoFile},
		{"sslmode=require", "", ca, "verify-ca", ca},
		{"sslmode=disable", "", "system", "verify-full", "system"},
	} {
		t.Setenv("PGSSLMODE", tc.envMode)
		t.Setenv("PGSSLROOTCERT", tc.root)
		env, err := backupTLSFor(t, "postgres://u@db.example/x?"+tc.query, certDir, os.Getenv)
		if err != nil || backupEnvValue(env, "PGSSLMODE") != tc.mode || backupEnvValue(env, "PGSSLROOTCERT") != tc.toolRoot {
			t.Errorf("%q PGSSLMODE=%q root=%q: %q, %v; want %s with root %s", tc.query, tc.envMode, tc.root, env, err, tc.mode, tc.toolRoot)
		}
	}
	t.Setenv("PGSSLMODE", "")
	t.Setenv("PGSSLROOTCERT", "")
	// The classification itself agrees with each explicit pgx mode.
	for _, mode := range []string{"disable", "allow", "prefer", "require", "verify-ca", "verify-full"} {
		cfg, err := pgx.ParseConfig("postgres://u@db.example/x?sslmode=" + mode)
		if err != nil {
			t.Fatal(err)
		}
		if got := pgxTLSMode(cfg); got != mode {
			t.Errorf("sslmode=%s read back as %s", mode, got)
		}
	}
}

// pgx's own parser enforces which DATABASE_URL settings the worker accepts;
// anything else the tools could not apply the same way stops the worker.
func TestBackupToolsRefuseUnreproducibleSettings(t *testing.T) {
	files := t.TempDir()
	ca, _ := writeSyntheticPEM(t, files, "ca.pem", "ca.key")
	cert, key := writeSyntheticPEM(t, files, "client.pem", "client.key")
	certDir := isolateBackupTLS(t)
	quote := func(v string) string { return "'" + strings.NewReplacer(`\`, `\\`, `'`, `\'`).Replace(v) + "'" }
	none := func(string) string { return "" }
	with := func(env map[string]string) func(string) string { return func(k string) string { return env[k] } }
	// Settings outside the allowlist, in URL and keyword form, pgx-parseable.
	for _, dsn := range []string{
		"postgres://u@db.example/x?sslmode=verify-ca&sslrootcert=" + url.QueryEscape(ca),
		"postgres://u@db.example/x?sslmode=require&sslcert=" + url.QueryEscape(cert) + "&sslkey=" + url.QueryEscape(key),
		"postgres://u@db.example/x?sslmode=require&sslpassword=secret",
		"postgres://u@db.example/x?sslmode=require&target_session_attrs=any",
		"postgres://u@db.example/x?sslmode=require&options=-csearch_path%3Dpublic",
		"host=db.example sslmode=verify-ca sslrootcert=" + quote(ca),
		"host=db.example\fsslmode=verify-ca\vsslrootcert=" + quote(ca),
	} {
		if env, err := backupTLSFor(t, dsn, certDir, none); err == nil {
			t.Errorf("%s: accepted as %q", dsn, env)
		}
	}
	for _, dsn := range []string{
		"postgres://u:pw@db.example:5433/x?sslmode=require&application_name=bonfire&connect_timeout=5&statement_timeout=30000&lock_timeout=8000",
		"host=db.example port=5433 user=u password='a b' dbname=x sslmode=require application_name=bonfire",
		"postgres://u@db.example/x?ssl=true",
	} {
		if env, err := backupTLSFor(t, dsn, certDir, none); err != nil || backupEnvValue(env, "PGSSLMODE") != "require" {
			t.Errorf("%s: %q, %v", dsn, env, err)
		}
	}
	plain := "postgres://u@db.example/x?sslmode=require"
	for _, env := range []map[string]string{{"PGSERVICE": "prod"}, {"PGSSLPASSWORD": "secret"}, {"PGSSLCRL": "/crl.pem"},
		{"BONFIRE_BACKUP_PGSSLMODE": "prefer"}, {"BONFIRE_BACKUP_PGSSLMODE": "sometimes"}, {"BONFIRE_BACKUP_PGSSLMODE": "verify-ca"}} {
		if got, err := backupTLSFor(t, plain, certDir, with(env)); err == nil {
			t.Errorf("%v: accepted as %q", env, got)
		}
	}
	if env, err := backupTLSFor(t, plain, certDir, with(map[string]string{"BONFIRE_BACKUP_PGSSLMODE": "verify-full"})); err != nil ||
		strings.Join(env, " ") != "PGSSLCERTMODE=disable PGSSLMODE=verify-full PGSSLROOTCERT=system" {
		t.Errorf("a stronger override was not applied: %q, %v", env, err)
	}
	// require with a named root already verifies the CA (pgx and libpq), so
	// an override of require is that same policy, not a weaker one.
	t.Setenv("PGSSLROOTCERT", ca)
	if env, err := backupTLSFor(t, plain, certDir, func(k string) string {
		return map[string]string{"BONFIRE_BACKUP_PGSSLMODE": "require", "PGSSLROOTCERT": ca}[k]
	}); err != nil || backupEnvValue(env, "PGSSLMODE") != "verify-ca" || backupEnvValue(env, "PGSSLROOTCERT") != ca {
		t.Errorf("require with a named root was refused or weakened: %q, %v", env, err)
	}
	// pgx confirms the root itself: tools that would get another root stop.
	if env, err := backupTLSFor(t, plain, certDir, none); err == nil {
		t.Errorf("tools without the root pgx loaded were accepted: %q", env)
	}
	t.Setenv("PGSSLROOTCERT", "")
	// The system store is used only as the distribution ships it.
	full := "postgres://u@db.example/x?sslmode=verify-full"
	for _, env := range []map[string]string{{"SSL_CERT_FILE": ca}, {"SSL_CERT_DIR": files}} {
		if got, err := backupTLSFor(t, full, certDir, with(env)); err == nil {
			t.Errorf("%v with system roots was accepted as %q", env, got)
		}
	}
	t.Setenv("PGSSLROOTCERT", ca)
	if env, err := backupTLSFor(t, full, certDir, with(map[string]string{"PGSSLROOTCERT": ca, "SSL_CERT_DIR": files})); err != nil || backupEnvValue(env, "PGSSLROOTCERT") != ca {
		t.Errorf("a named root was refused because of SSL_CERT_DIR: %q, %v", env, err)
	}
	t.Setenv("PGSSLROOTCERT", "")
	// The tools receive only the first host; a host list stops the worker,
	// while a list in PGHOST/PGPORT does not disturb a single-endpoint URL.
	for _, dsn := range []string{"host=db.example,/var/run/postgresql sslmode=verify-full", "postgres://u@db1.example,db2.example/x?sslmode=verify-full"} {
		if env, err := backupTLSFor(t, dsn, certDir, none); err == nil {
			t.Errorf("%s: several hosts were accepted as %q", dsn, env)
		}
	}
	t.Setenv("PGHOST", "db-a.example,db-b.example")
	t.Setenv("PGPORT", "5432,5433")
	if env, err := backupTLSFor(t, "postgres://u@db-a.example:5432/x?sslmode=verify-full", certDir, none); err != nil {
		t.Errorf("a single-endpoint DATABASE_URL was refused under a PGPORT list: %q, %v", env, err)
	}
}

// The default certificate files come from pgconn's directory, the client
// pair only when both files exist, and each environment variable overrides
// its own key. A root added after the worker started is refused until a
// restart, because the worker's connection does not trust it.
func TestBackupToolsUseDefaultCertificates(t *testing.T) {
	certDir := isolateBackupTLS(t)
	if certDir == "" || !strings.HasPrefix(certDir, os.Getenv("USERPROFILE")) {
		t.Fatalf("certificate directory %q does not follow the environment", certDir)
	}
	full := "postgres://u@db.example/x?sslmode=verify-full"
	started, err := pgx.ParseConfig(full)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(certDir, 0o700); err != nil {
		t.Fatal(err)
	}
	root := filepath.Join(certDir, "root.crt")
	writeSyntheticPEM(t, certDir, "root.crt", "root.key")
	writeSyntheticPEM(t, certDir, "postgresql.crt", "unused.key")
	if env, err := backupClientTLS(started, full, certDir, os.Getenv); err == nil {
		t.Fatalf("a root certificate pgx never loaded was used: %q", env)
	}
	env, err := backupTLSFor(t, full, certDir, os.Getenv)
	if got := strings.Join(env, " "); err != nil || got != "PGSSLCERTMODE=disable PGSSLMODE=verify-full PGSSLROOTCERT="+root {
		t.Fatalf("a client certificate without its key was used: %q, %v", got, err)
	}
	writeSyntheticPEM(t, certDir, "postgresql.crt", "postgresql.key")
	env, err = backupTLSFor(t, full, certDir, os.Getenv)
	if err != nil || backupEnvValue(env, "PGSSLCERT") != filepath.Join(certDir, "postgresql.crt") || backupEnvValue(env, "PGSSLKEY") != filepath.Join(certDir, "postgresql.key") {
		t.Fatalf("the default client pair was not used: %q, %v", env, err)
	}
	// PGSSLCERT overrides only the certificate; the default key stays. The
	// copy matches that key, so pgx itself accepts the combination.
	override := filepath.Join(t.TempDir(), "override.crt")
	raw, err := os.ReadFile(filepath.Join(certDir, "postgresql.crt"))
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(override, raw, 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PGSSLCERT", override)
	env, err = backupTLSFor(t, full, certDir, os.Getenv)
	if err != nil || backupEnvValue(env, "PGSSLCERT") != override || backupEnvValue(env, "PGSSLKEY") != filepath.Join(certDir, "postgresql.key") {
		t.Fatalf("per-key precedence differs from pgx: %q, %v", env, err)
	}
}
