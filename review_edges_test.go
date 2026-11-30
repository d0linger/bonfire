package main

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/json"
	"encoding/pem"
	"math/big"
	"net/http"
	"net/http/httptest"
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

// Every combination pgx accepts must give the backup tools exactly the mode
// pgx resolved, with the certificate inputs that mode needs. pgx itself is
// the reference, not a hand-written table.
func TestBackupToolsMatchPgxPolicy(t *testing.T) {
	files := t.TempDir()
	ca, _ := writeSyntheticPEM(t, files, "ca.pem", "ca.key")
	cert, key := writeSyntheticPEM(t, files, "client.pem", "client.key")
	plusCA, _ := writeSyntheticPEM(t, files, "ca+plus.pem", "ca+plus.key")
	home := isolateBackupTLS(t)
	checked := 0
	for _, mode := range []string{"", "sslmode=disable", "sslmode=allow", "sslmode=prefer", "sslmode=require", "sslmode=verify-ca", "sslmode=verify-full", "ssl=true"} {
		for _, rootParam := range []string{"", "sslrootcert=" + ca, "sslrootcert=system", "sslrootcert=", "sslrootcert=" + plusCA} {
			for _, client := range []string{"", "sslcert=" + cert + "&sslkey=" + key} {
				for _, environment := range []map[string]string{{}, {"PGSSLMODE": "verify-ca"}, {"PGSSLROOTCERT": ca}} {
					for _, name := range []string{"PGSSLMODE", "PGSSLROOTCERT"} {
						t.Setenv(name, environment[name])
					}
					query := strings.Trim(strings.Join([]string{mode, rootParam, client}, "&"), "&")
					for strings.Contains(query, "&&") {
						query = strings.ReplaceAll(query, "&&", "&")
					}
					url := "postgres://u@db.example/x?" + query
					cfg, err := pgx.ParseConfig(url)
					if err != nil {
						continue // pgx refuses it, so the worker does not start either
					}
					env, err := backupClientTLS(cfg, url, home, os.Getenv)
					want := pgxTLSMode(cfg)
					if want == "verify-ca" && cfg.TLSConfig.RootCAs == nil {
						// libpq has no system store for verify-ca.
						if err == nil {
							t.Errorf("%s %v: verify-ca without a named root was accepted", url, environment)
						}
						continue
					}
					if err != nil {
						t.Errorf("%s %v: refused: %v", url, environment, err)
						continue
					}
					checked++
					if got := backupEnvValue(env, "PGSSLMODE"); got != want {
						t.Errorf("%s %v: tools use %s, pgx %s", url, environment, got, want)
					}
					root := backupEnvValue(env, "PGSSLROOTCERT")
					if (want == "verify-ca" || want == "verify-full") && root == "" {
						t.Errorf("%s %v: %s without a root certificate", url, environment, want)
					}
					if root == "system" && want != "verify-full" {
						t.Errorf("%s %v: system roots with %s", url, environment, want)
					}
					if want != "disable" && client != "" && backupEnvValue(env, "PGSSLCERT") != cert {
						t.Errorf("%s %v: client certificate not passed on", url, environment)
					}
					// libpq never falls back to its own default files.
					if want != "disable" && client == "" && backupEnvValue(env, "PGSSLCERTMODE") != "disable" {
						t.Errorf("%s %v: libpq could load a default client certificate: %q", url, environment, env)
					}
					if (want == "allow" || want == "prefer" || want == "require" && cfg.TLSConfig.RootCAs == nil) && root != libpqNoFile {
						t.Errorf("%s %v: libpq could load a default root for %s: %q", url, environment, want, env)
					}
				}
			}
		}
	}
	if checked < 100 {
		t.Fatalf("only %d combinations reached the comparison", checked)
	}
	// Keyword/value strings: spaces around '=' and a quoted path with a space.
	t.Setenv("PGSSLMODE", "")
	t.Setenv("PGSSLROOTCERT", "")
	spaced := filepath.Join(t.TempDir(), "my certs")
	if err := os.MkdirAll(spaced, 0o700); err != nil {
		t.Fatal(err)
	}
	spacedCA, _ := writeSyntheticPEM(t, spaced, "ca.pem", "ca.key")
	for _, dsn := range []string{
		"host=db.example sslmode = verify-full",
		"host=db.example sslmode=verify-ca sslrootcert='" + spacedCA + "'",
		"host = db.example  password='a b' sslmode= require",
		"host=db.example sslmode=require sslrootcert='" + spacedCA + "'",
	} {
		cfg, err := pgx.ParseConfig(dsn)
		if err != nil {
			t.Fatalf("%s: %v", dsn, err)
		}
		env, err := backupClientTLS(cfg, dsn, home, os.Getenv)
		if err != nil || backupEnvValue(env, "PGSSLMODE") != pgxTLSMode(cfg) {
			t.Errorf("%s: tools %q (%v), pgx %s", dsn, env, err, pgxTLSMode(cfg))
		}
		if strings.Contains(dsn, spacedCA) && backupEnvValue(env, "PGSSLROOTCERT") != spacedCA {
			t.Errorf("%s: root certificate path %q", dsn, backupEnvValue(env, "PGSSLROOTCERT"))
		}
	}
	// An explicitly empty root wins over the environment, as in pgx.
	t.Setenv("PGSSLROOTCERT", ca)
	for _, dsn := range []string{"host=db.example sslmode=verify-full sslrootcert=''", "postgres://u@db.example/x?sslmode=verify-full&sslrootcert="} {
		cfg, err := pgx.ParseConfig(dsn)
		if err != nil {
			t.Fatal(err)
		}
		if env, err := backupClientTLS(cfg, dsn, home, os.Getenv); err != nil || backupEnvValue(env, "PGSSLROOTCERT") != "system" {
			t.Errorf("%s: an explicitly empty root did not select system roots: %q, %v", dsn, env, err)
		}
	}
	t.Setenv("PGSSLROOTCERT", "")
	// pgx confirms the root input itself: a connection string the tools
	// read differently from pgx stops the worker.
	cfg, err := pgx.ParseConfig("postgres://u@db.example/x?sslmode=verify-ca&sslrootcert=" + ca)
	if err != nil {
		t.Fatal(err)
	}
	if env, err := backupClientTLS(cfg, "postgres://u@db.example/x?sslmode=verify-ca", home, os.Getenv); err == nil {
		t.Errorf("tools with other root certificates than pgx were accepted: %q", env)
	}
	// The system store is used only as the distribution provides it: a
	// redirected store (SSL_CERT_FILE, SSL_CERT_DIR) needs a named root,
	// which then works whatever those variables say.
	trustStore := func(env map[string]string) func(string) string {
		return func(k string) string { return env[k] }
	}
	for _, tc := range []struct {
		dsn  string
		env  map[string]string
		root string // "" means refused
	}{
		{"host=db.example sslmode=verify-full", nil, "system"},
		{"host=db.example sslmode=verify-full", map[string]string{"SSL_CERT_FILE": plusCA}, ""},
		{"host=db.example sslmode=verify-full", map[string]string{"SSL_CERT_DIR": files}, ""},
		{"host=db.example sslmode=require sslrootcert=system", map[string]string{"SSL_CERT_DIR": files}, ""},
		{"host=db.example sslmode=verify-full sslrootcert=" + ca, map[string]string{"SSL_CERT_DIR": files}, ca},
		{"host=db.example sslmode=verify-ca", map[string]string{"SSL_CERT_FILE": plusCA}, ""},
		{"host=db.example sslmode=verify-ca", map[string]string{"PGSSLROOTCERT": ca}, ca},
	} {
		t.Setenv("PGSSLROOTCERT", tc.env["PGSSLROOTCERT"])
		cfg, err := pgx.ParseConfig(tc.dsn)
		if err != nil {
			t.Fatal(err)
		}
		env, err := backupClientTLS(cfg, tc.dsn, home, trustStore(tc.env))
		if tc.root == "" && err == nil {
			t.Errorf("%s %v: accepted as %q", tc.dsn, tc.env, env)
		}
		if tc.root != "" && (err != nil || backupEnvValue(env, "PGSSLROOTCERT") != tc.root || backupEnvValue(env, "SSL_CERT_DIR") != "") {
			t.Errorf("%s %v: %q, %v, want root %s", tc.dsn, tc.env, env, err, tc.root)
		}
	}
	t.Setenv("PGSSLROOTCERT", "")
	// pgx's connection-string whitespace includes vertical tab and form feed.
	spacedDSN := "host=db.example\fsslmode=verify-ca\vsslrootcert=" + ca
	if cfg, err := pgx.ParseConfig(spacedDSN); err != nil {
		t.Fatal(err)
	} else if env, err := backupClientTLS(cfg, spacedDSN, home, os.Getenv); err != nil || backupEnvValue(env, "PGSSLROOTCERT") != ca {
		t.Errorf("form feed or vertical tab separated settings were misread: %q, %v", env, err)
	}
	// A host and port list in the environment does not disturb the probe
	// when DATABASE_URL names one endpoint.
	t.Setenv("PGHOST", "db-a.example,db-b.example")
	t.Setenv("PGPORT", "5432,5433")
	portDSN := "postgres://u@db-a.example:5432/x?sslmode=verify-full&sslrootcert=" + ca
	if cfg, err := pgx.ParseConfig(portDSN); err != nil {
		t.Fatal(err)
	} else if env, err := backupClientTLS(cfg, portDSN, home, os.Getenv); err != nil {
		t.Errorf("a single-endpoint DATABASE_URL was refused under PGPORT=5432,5433: %q, %v", env, err)
	}
	t.Setenv("PGHOST", "")
	t.Setenv("PGPORT", "")
	// The tools receive only the first host, so a host list stops the worker.
	for _, dsn := range []string{"host=db.example,/var/run/postgresql sslmode=verify-full", "postgres://u@db1.example,db2.example/x?sslmode=verify-full"} {
		cfg, err := pgx.ParseConfig(dsn)
		if err != nil {
			t.Fatal(err)
		}
		if env, err := backupClientTLS(cfg, dsn, home, os.Getenv); err == nil {
			t.Errorf("%s: several hosts were accepted as %q", dsn, env)
		}
	}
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

// Settings libpq cannot receive the same way stop the worker, and the
// override can only strengthen the mode.
func TestBackupToolsRefuseUnreproducibleSettings(t *testing.T) {
	home := isolateBackupTLS(t)
	cfg, err := pgx.ParseConfig("postgres://u@db/x?sslmode=require")
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		url string
		env map[string]string
	}{
		{"postgres://u@db/x?sslmode=require&service=prod", nil},
		{"postgres://u@db/x?sslmode=require", map[string]string{"PGSERVICE": "prod"}},
		{"postgres://u@db/x?sslmode=require&sslpassword=secret", nil},
		{"postgres://u@db/x?sslmode=require", map[string]string{"PGSSLPASSWORD": "secret"}},
		{"postgres://u@db/x?sslmode=require&sslcrl=/crl.pem", nil},
		{"postgres://u@db/x?sslmode=require", map[string]string{"BONFIRE_BACKUP_PGSSLMODE": "prefer"}},
		{"postgres://u@db/x?sslmode=require", map[string]string{"BONFIRE_BACKUP_PGSSLMODE": "sometimes"}},
	} {
		if env, err := backupClientTLS(cfg, tc.url, home, func(k string) string { return tc.env[k] }); err == nil {
			t.Errorf("%s %v: accepted as %q", tc.url, tc.env, env)
		}
	}
	env, err := backupClientTLS(cfg, "postgres://u@db/x?sslmode=require", home, func(k string) string {
		return map[string]string{"BONFIRE_BACKUP_PGSSLMODE": "verify-full"}[k]
	})
	if err != nil || strings.Join(env, " ") != "PGSSLCERTMODE=disable PGSSLMODE=verify-full PGSSLROOTCERT=system" {
		t.Errorf("a stronger override was not applied: %q, %v", env, err)
	}
	if env, err := backupClientTLS(cfg, "postgres://u@db/x?sslmode=require", home, func(k string) string {
		return map[string]string{"BONFIRE_BACKUP_PGSSLMODE": "verify-ca"}[k]
	}); err == nil {
		t.Errorf("verify-ca without any root certificate was accepted: %q", env)
	}
}

// The default certificate files come from the same directory as in pgconn,
// and the client pair is used only when both files exist.
func TestBackupToolsUseHomeCertificateDefaults(t *testing.T) {
	home := isolateBackupTLS(t)
	if home == "" || !strings.HasPrefix(home, os.Getenv("USERPROFILE")) {
		t.Fatalf("certificate directory %q does not follow the environment", home)
	}
	started, err := pgx.ParseConfig("postgres://u@db/x?sslmode=verify-full")
	if err != nil {
		t.Fatal(err)
	}
	dir := home
	if err := os.MkdirAll(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	writeSyntheticPEM(t, dir, "root.crt", "root.key")
	writeSyntheticPEM(t, dir, "postgresql.crt", "unused.key")
	none := func(string) string { return "" }
	// A root certificate added after the worker started is not the one its
	// connection trusts, so the tools refuse it until a restart.
	if env, err := backupClientTLS(started, "postgres://u@db/x?sslmode=verify-full", home, none); err == nil {
		t.Fatalf("a root certificate pgx never loaded was used: %q", env)
	}
	cfg, err := pgx.ParseConfig("postgres://u@db/x?sslmode=verify-full")
	if err != nil {
		t.Fatal(err)
	}
	env, err := backupClientTLS(cfg, "postgres://u@db/x?sslmode=verify-full", home, none)
	if got := strings.Join(env, " "); err != nil || got != "PGSSLCERTMODE=disable PGSSLMODE=verify-full PGSSLROOTCERT="+filepath.Join(dir, "root.crt") {
		t.Fatalf("a client certificate without its key was used: %q, %v", got, err)
	}
	writeSyntheticPEM(t, dir, "postgresql.crt", "postgresql.key")
	env, err = backupClientTLS(cfg, "postgres://u@db/x?sslmode=verify-full", home, none)
	if err != nil || backupEnvValue(env, "PGSSLCERT") != filepath.Join(dir, "postgresql.crt") || backupEnvValue(env, "PGSSLKEY") != filepath.Join(dir, "postgresql.key") {
		t.Fatalf("the default client pair was not used: %q, %v", env, err)
	}
	// As in pgconn, each key is overridden on its own: a URL certificate
	// keeps the default key.
	env, err = backupClientTLS(cfg, "postgres://u@db/x?sslmode=verify-full&sslcert=/run/url.crt", home, none)
	if err != nil || backupEnvValue(env, "PGSSLCERT") != "/run/url.crt" || backupEnvValue(env, "PGSSLKEY") != filepath.Join(dir, "postgresql.key") {
		t.Fatalf("per-key precedence differs from pgx: %q, %v", env, err)
	}
}
