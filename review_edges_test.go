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

// The browser (web/evidence.js attachmentNameFits) checks the same vectors,
// so a name the server refuses is never queued offline.
func TestAttachmentNameLimitMatchesBrowser(t *testing.T) {
	raw, err := os.ReadFile("tests/attachment-name-vectors.json")
	if err != nil {
		t.Fatal(err)
	}
	var vectors []struct {
		Name string
		Fits bool
	}
	if err = json.Unmarshal(raw, &vectors); err != nil || len(vectors) < 5 {
		t.Fatalf("attachment name vectors: %d, %v", len(vectors), err)
	}
	for _, v := range vectors {
		if attachmentNameFits(v.Name) != v.Fits {
			t.Errorf("%d characters: fits=%t, want %t", len([]rune(v.Name)), !v.Fits, v.Fits)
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
	names := append([]string{"BONFIRE_BACKUP_PGSSLMODE", "SSL_CERT_FILE", "SSL_CERT_DIR"}, backupAppliedEnv...)
	names = append(names, backupForwardedEnv...)
	for _, name := range environmentNames() {
		if strings.HasPrefix(name, "PG") {
			names = append(names, name)
		}
	}
	for _, name := range names {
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
// resolved and the same certificate files, with no room for libpq defaults.
// Verifying modes need a named CA file; neither side's system store is used.
func TestBackupToolsMatchPgxPolicy(t *testing.T) {
	files := t.TempDir()
	ca, _ := writeSyntheticPEM(t, files, "ca.pem", "ca.key")
	cert, key := writeSyntheticPEM(t, files, "client.pem", "client.key")
	certDir := isolateBackupTLS(t)
	checked, refused := 0, 0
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
					if (want == "verify-ca" || want == "verify-full") && (root == "" || root == "system") {
						if err == nil {
							t.Errorf("%s: %s without a named CA file was accepted: %q", desc, want, env)
						}
						refused++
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
					if want == "allow" || want == "prefer" || want == "require" && root == "" {
						wantRoot = libpqNoFile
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
	if checked < 30 || refused < 20 {
		t.Fatalf("only %d accepted and %d refused combinations reached the comparison", checked, refused)
	}
	// Fixed expectations, independent of pgxTLSMode: an explicit URL mode wins
	// over PGSSLMODE, a named root makes require verify the CA, and the system
	// store (implied or sslrootcert=system) is never used.
	for _, tc := range []struct{ query, envMode, root, mode, toolRoot string }{
		{"sslmode=require", "verify-ca", "", "require", libpqNoFile},
		{"", "", "", "prefer", libpqNoFile},
		{"sslmode=prefer", "", ca, "prefer", libpqNoFile},
		{"sslmode=require", "", ca, "verify-ca", ca},
		{"sslmode=verify-full", "", ca, "verify-full", ca},
		{"", "verify-full", "", "", ""},
		{"sslmode=disable", "", "system", "", ""},
	} {
		t.Setenv("PGSSLMODE", tc.envMode)
		t.Setenv("PGSSLROOTCERT", tc.root)
		env, err := backupTLSFor(t, "postgres://u@db.example/x?"+tc.query, certDir, os.Getenv)
		switch {
		case tc.mode == "" && err == nil:
			t.Errorf("%q PGSSLMODE=%q root=%q: accepted as %q, want a refusal", tc.query, tc.envMode, tc.root, env)
		case tc.mode != "" && (err != nil || backupEnvValue(env, "PGSSLMODE") != tc.mode || backupEnvValue(env, "PGSSLROOTCERT") != tc.toolRoot):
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

// pgx's own parser enforces which DATABASE_URL settings the worker accepts,
// the override can only strengthen the mode, and pgx confirms the root.
func TestBackupToolsRefuseUnreproducibleSettings(t *testing.T) {
	files := t.TempDir()
	ca, _ := writeSyntheticPEM(t, files, "ca.pem", "ca.key")
	cert, key := writeSyntheticPEM(t, files, "client.pem", "client.key")
	certDir := isolateBackupTLS(t)
	quote := func(v string) string { return "'" + strings.NewReplacer(`\`, `\\`, `'`, `\'`).Replace(v) + "'" }
	none := func(string) string { return "" }
	with := func(env map[string]string) func(string) string { return func(k string) string { return env[k] } }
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
	for _, override := range []string{"prefer", "sometimes", "verify-ca", "verify-full"} {
		if got, err := backupTLSFor(t, plain, certDir, with(map[string]string{"BONFIRE_BACKUP_PGSSLMODE": override})); err == nil {
			t.Errorf("BONFIRE_BACKUP_PGSSLMODE=%s without a named root: accepted as %q", override, got)
		}
	}
	// With a named root, a stronger override applies, and require is the
	// same CA-verifying policy as verify-ca, not a weaker one.
	t.Setenv("PGSSLROOTCERT", ca)
	withRoot := func(override string) func(string) string {
		return with(map[string]string{"BONFIRE_BACKUP_PGSSLMODE": override, "PGSSLROOTCERT": ca})
	}
	if env, err := backupTLSFor(t, plain, certDir, withRoot("verify-full")); err != nil || backupEnvValue(env, "PGSSLMODE") != "verify-full" || backupEnvValue(env, "PGSSLROOTCERT") != ca {
		t.Errorf("a stronger override with a named root was not applied: %q, %v", env, err)
	}
	if env, err := backupTLSFor(t, plain, certDir, withRoot("require")); err != nil || backupEnvValue(env, "PGSSLMODE") != "verify-ca" {
		t.Errorf("require with a named root was refused or weakened: %q, %v", env, err)
	}
	// pgx confirms the root itself: tools that would get another root stop.
	if env, err := backupTLSFor(t, plain, certDir, none); err == nil {
		t.Errorf("tools without the root pgx loaded were accepted: %q", env)
	}
	t.Setenv("PGSSLROOTCERT", "")
	// The tools receive only the first host; a host list stops the worker,
	// while a list in PGHOST/PGPORT does not disturb a single-endpoint URL.
	for _, dsn := range []string{"host=db.example,/var/run/postgresql sslmode=require", "postgres://u@db1.example,db2.example/x?sslmode=require"} {
		if env, err := backupTLSFor(t, dsn, certDir, none); err == nil {
			t.Errorf("%s: several hosts were accepted as %q", dsn, env)
		}
	}
	t.Setenv("PGHOST", "db-a.example,db-b.example")
	t.Setenv("PGPORT", "5432,5433")
	if env, err := backupTLSFor(t, "postgres://u@db-a.example:5432/x?sslmode=require", certDir, none); err != nil {
		t.Errorf("a single-endpoint DATABASE_URL was refused under a PGPORT list: %q, %v", env, err)
	}
}

// Every PG* variable is applied through pgx, passed on unchanged, or
// refused; an unknown PG* name is refused as well.
func TestBackupEnvironmentPolicy(t *testing.T) {
	env := map[string]string{"PGHOST": "db", "PGPASSFILE": "/run/pass", "PGREQUIREAUTH": "scram-sha-256", "PGCHANNELBINDING": "require", "HOME": "/root"}
	get := func(k string) string { return env[k] }
	forwarded, err := backupEnvironment([]string{"HOME", "PGHOST", "PGPASSFILE", "PGREQUIREAUTH", "PGCHANNELBINDING"}, get)
	if err != nil || strings.Join(forwarded, " ") != "PGREQUIREAUTH=scram-sha-256 PGCHANNELBINDING=require" && strings.Join(forwarded, " ") != "PGCHANNELBINDING=require PGREQUIREAUTH=scram-sha-256" {
		t.Fatalf("authentication restrictions were not passed on: %q, %v", forwarded, err)
	}
	for _, name := range []string{"PGSERVICE", "PGSSLPASSWORD", "PGSSLCRL", "PGSSLCERTMODE", "PGSSLNEGOTIATION", "PGGSSENCMODE", "PGSOMETHINGNEW"} {
		if _, err := backupEnvironment([]string{name}, func(string) string { return "x" }); err == nil {
			t.Errorf("%s was accepted", name)
		}
	}
	if _, err := backupEnvironment([]string{"PGSERVICE"}, func(string) string { return "" }); err != nil {
		t.Errorf("an empty PGSERVICE was refused: %v", err)
	}
}

// The tools get a private copy of the root certificate as pgx loaded it at
// start; replacing the configured file afterwards changes nothing for them.
// The pin directory check compares whole path elements of absolute paths.
func TestWithinDirComparesWholeElements(t *testing.T) {
	base := t.TempDir()
	dir := filepath.Join(base, "state", "tls")
	t.Chdir(base)
	for _, c := range []struct {
		path   string
		inside bool
	}{
		{filepath.Join(dir, "root.crt"), true},
		{filepath.Join(dir, "..ca.pem"), true},
		{dir, true},
		{filepath.Join("state", "tls", "operator-ca.pem"), true},
		{filepath.Join(base, "state", "ca.pem"), false},
		{filepath.Join(base, "state", "tls2", "ca.pem"), false},
		{filepath.Join("state", "ca.pem"), false},
	} {
		if got := withinDir(dir, c.path); got != c.inside {
			t.Errorf("withinDir(%q) = %v, want %v", c.path, got, c.inside)
		}
	}
}

func TestBackupRootIsPinnedAtStart(t *testing.T) {
	files := t.TempDir()
	ca, _ := writeSyntheticPEM(t, files, "ca.pem", "ca.key")
	certDir := isolateBackupTLS(t)
	t.Setenv("PGSSLROOTCERT", ca)
	cfg, err := pgx.ParseConfig("postgres://u@db.example/x?sslmode=verify-ca")
	if err != nil {
		t.Fatal(err)
	}
	env, err := backupToolEnv(cfg, "postgres://u@db.example/x?sslmode=verify-ca", certDir, os.Getenv, nil)
	if err != nil {
		t.Fatal(err)
	}
	// Without a root nothing is written: the worker's root file system is
	// read-only, so even creating the pin directory must wait for a root.
	untouched := filepath.Join(t.TempDir(), "tls")
	if _, err = pinBackupRoot(cfg, []string{"PGSSLMODE=disable"}, untouched); err != nil {
		t.Fatal(err)
	}
	if _, err = os.Stat(untouched); !os.IsNotExist(err) {
		t.Fatalf("the pin directory was created without a root: %v", err)
	}
	pinDir := filepath.Join(t.TempDir(), "tls")
	// A leftover from an earlier start is replaced, never reused.
	if err = os.Mkdir(pinDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(pinDir, "root.crt"), []byte("stale"), 0o644); err != nil {
		t.Fatal(err)
	}
	pinned, err := pinBackupRoot(cfg, env, pinDir)
	if err != nil {
		t.Fatal(err)
	}
	// A configured root inside the pin directory would be its own copy.
	if _, err = pinBackupRoot(cfg, []string{"PGSSLROOTCERT=" + filepath.Join(pinDir, "root.crt")}, pinDir); err == nil {
		t.Fatal("a root inside the pin directory was accepted")
	}
	copyPath := backupEnvValue(pinned, "PGSSLROOTCERT")
	original, err := os.ReadFile(ca)
	if err != nil {
		t.Fatal(err)
	}
	if copyPath == ca || !strings.HasPrefix(copyPath, pinDir) {
		t.Fatalf("the root was not copied: %q", pinned)
	}
	writeSyntheticPEM(t, files, "ca.pem", "ca.key") // rotation after start
	if got, err := os.ReadFile(copyPath); err != nil || string(got) != string(original) {
		t.Fatalf("the tools' root changed with the configured file: %v", err)
	}
	// A root replaced between pgx's load and the copy stops the worker.
	if _, err = pinBackupRoot(cfg, env, t.TempDir()); err == nil {
		t.Fatal("a root that differs from pgx's was pinned")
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
