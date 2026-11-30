package main

import (
	"encoding/json"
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

func TestEvidenceFilenameMatchesDetectedType(t *testing.T) {
	for _, tc := range []struct{ name, kind, want string }{
		{"Rechnung-2081.pdf.bat", "application/pdf", "Rechnung-2081.pdf.bat.pdf"},
		{"Beleg.PDF", "application/pdf", "Beleg.PDF"},
		{"photo.jpeg", "image/jpeg", "photo.jpeg"},
		{"scan.hta", "image/png", "scan.hta.png"},
		{"../..\x5cevil\r\n.png", "image/png", "....evil.png"},
		{"   ", "image/jpeg", "Receipt.jpg"},
		{strings.Repeat("ä", 200), "application/pdf", strings.Repeat("ä", 60) + ".pdf"},
	} {
		if got := evidenceFilename(tc.name, tc.kind); got != tc.want {
			t.Errorf("evidenceFilename(%q, %s) = %q, want %q", tc.name, tc.kind, got, tc.want)
		}
	}
}

func TestBackupToolsInheritDatabaseTLSPolicy(t *testing.T) {
	bundle := t.TempDir() + "/ca-bundle.crt"
	if err := os.WriteFile(bundle, []byte("synthetic"), 0o600); err != nil {
		t.Fatal(err)
	}
	saved := systemCABundles
	systemCABundles = []string{t.TempDir() + "/missing.crt", bundle}
	t.Cleanup(func() { systemCABundles = saved })
	emptyHome := t.TempDir()
	privateHome := t.TempDir()
	if err := os.MkdirAll(privateHome+"/.postgresql", 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(privateHome+"/.postgresql/root.crt", []byte("synthetic"), 0o600); err != nil {
		t.Fatal(err)
	}
	homeRoot := "PGSSLROOTCERT=" + filepath.Join(privateHome, ".postgresql", "root.crt")
	for _, tc := range []struct {
		url, home string
		env       map[string]string
		want      string
	}{
		{"postgres://u@db/x?sslmode=disable", emptyHome, nil, "PGSSLMODE=disable"},
		{"postgres://u@db/x?sslmode=disable&pool_max_conns=8&statement_timeout=30000", emptyHome, nil, "PGSSLMODE=disable"},
		{"postgres://u@db/x?sslmode=verify-full", emptyHome, nil, "PGSSLMODE=verify-full PGSSLROOTCERT=system"},
		{"postgres://u@db/x?sslmode=verify-ca", emptyHome, nil, "PGSSLMODE=verify-ca PGSSLROOTCERT=" + bundle},
		{"postgres://u@db/x?sslmode=verify-ca&sslrootcert=/run/ca.pem", emptyHome, nil, "PGSSLMODE=verify-ca PGSSLROOTCERT=/run/ca.pem"},
		{"postgres://u@db/x?sslmode=require&sslcert=/c&sslkey=/k", emptyHome, nil, "PGSSLCERT=/c PGSSLKEY=/k PGSSLMODE=require"},
		{"postgres://u@db/x?ssl=true", emptyHome, nil, "PGSSLMODE=require"},
		{"postgres://u@db/x?sslrootcert=system", emptyHome, nil, "PGSSLMODE=verify-full PGSSLROOTCERT=system"},
		{"postgres://u@db/x?sslmode=verify-full", privateHome, nil, "PGSSLMODE=verify-full " + homeRoot},
		{"postgres://u@db/x?sslmode=verify-full", emptyHome, map[string]string{"PGSSLROOTCERT": "/run/private-ca.pem"}, "PGSSLMODE=verify-full PGSSLROOTCERT=/run/private-ca.pem"},
		{"postgres://u@db/x?sslmode=verify-full&sslrootcert=/run/url-ca.pem", privateHome, map[string]string{"PGSSLROOTCERT": "/run/env-ca.pem"}, "PGSSLMODE=verify-full PGSSLROOTCERT=/run/url-ca.pem"},
		{"host=db sslmode = verify-full", emptyHome, nil, "PGSSLMODE=verify-full PGSSLROOTCERT=system"},
		{"host=db sslmode=verify-ca sslrootcert='/run/my certs/ca\\'s.pem'", emptyHome, nil, "PGSSLMODE=verify-ca PGSSLROOTCERT=/run/my certs/ca's.pem"},
		{"host = db  password='a b' sslmode= require", emptyHome, nil, "PGSSLMODE=require"},
		{"postgres://u@db/x", emptyHome, map[string]string{"PGSSLMODE": "require"}, "PGSSLMODE=require"},
		{"postgres://u@db/x", emptyHome, nil, "PGSSLMODE=prefer"},
		{"postgres://u@db/x?sslmode=require", emptyHome, map[string]string{"BONFIRE_BACKUP_PGSSLMODE": "verify-full"}, "PGSSLMODE=verify-full PGSSLROOTCERT=system"},
	} {
		env, err := backupClientTLS(tc.url, tc.home, func(k string) string { return tc.env[k] })
		if got := strings.Join(env, " "); err != nil || got != tc.want {
			t.Errorf("%s: got %q (%v), want %q", tc.url, got, err, tc.want)
		}
	}
	// Settings the backup tools cannot reproduce stop the worker instead of
	// silently connecting with a weaker policy.
	for _, tc := range []struct {
		url string
		env map[string]string
	}{
		{"postgres://u@db/x?service=prod", nil},
		{"postgres://u@db/x", map[string]string{"PGSERVICE": "prod"}},
		{"postgres://u@db/x?sslmode=verify-full&sslkey=/k&sslpassword=secret", nil},
		{"postgres://u@db/x?sslmode=verify-full", map[string]string{"PGSSLPASSWORD": "secret"}},
		{"postgres://u@db/x?sslmode=require&sslcrl=/crl.pem", nil},
		{"postgres://u@db/x?sslmode=require&sslrootcert=system", nil},
		{"postgres://u@db/x?sslmode=sometimes", nil},
	} {
		if env, err := backupClientTLS(tc.url, emptyHome, func(k string) string { return tc.env[k] }); err == nil {
			t.Errorf("%s %v: accepted as %q", tc.url, tc.env, env)
		}
	}
	systemCABundles = []string{t.TempDir() + "/missing.crt"}
	if _, err := backupClientTLS("postgres://u@db/x?sslmode=verify-ca", emptyHome, func(string) string { return "" }); err == nil {
		t.Error("verify-ca without any root certificate was accepted")
	}
}

func TestJournalActorsMapToLegacyIdentities(t *testing.T) {
	if storedJournalActor("Operator") != "legacy/Operator" || storedJournalActor("System") != "legacy/System" || storedJournalActor("service/system") != "service/system" {
		t.Fatal("journal actors are not mapped to their legacy identities")
	}
}

// The derived mode must never be weaker than what pgx resolves for the same
// connection string, whichever way it is written.
func TestBackupTLSIsNeverWeakerThanTheWorker(t *testing.T) {
	saved := systemCABundles
	bundle := t.TempDir() + "/ca-bundle.crt"
	if err := os.WriteFile(bundle, []byte("synthetic"), 0o600); err != nil {
		t.Fatal(err)
	}
	systemCABundles = []string{bundle}
	t.Cleanup(func() { systemCABundles = saved })
	for _, tc := range []struct {
		url, override string
		ok            bool
	}{
		{"postgres://u@db/x?sslmode=disable", "", true},
		{"postgres://u@db/x?sslmode=prefer", "", true},
		{"postgres://u@db/x?sslmode=allow", "", true},
		{"postgres://u@db/x?sslmode=require", "", true},
		{"postgres://u@db/x?sslmode=verify-full", "", true},
		{"postgres://u@db/x?sslrootcert=system", "", true},
		{"host=db sslmode=verify-full", "", true},
		{"postgres://u@db/x?sslmode=require", "verify-full", true},
		{"postgres://u@db/x?sslmode=verify-full", "require", false},
		{"postgres://u@db/x?sslmode=require", "disable", false},
	} {
		t.Setenv("PGSSLMODE", "")
		cfg, err := pgx.ParseConfig(tc.url)
		if err != nil {
			t.Fatalf("%s: %v", tc.url, err)
		}
		env, err := backupClientTLS(tc.url, t.TempDir(), func(k string) string {
			if k == "BONFIRE_BACKUP_PGSSLMODE" {
				return tc.override
			}
			return ""
		})
		if err != nil {
			t.Fatalf("%s: %v", tc.url, err)
		}
		if err = checkBackupTLS(cfg, env); (err == nil) != tc.ok {
			t.Errorf("%s override %q: check returned %v", tc.url, tc.override, err)
		}
	}
}
