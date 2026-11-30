package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"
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
	for _, tc := range []struct{ url, env, override, want string }{
		{"host=db sslmode = verify-full", "", "", "PGSSLMODE=verify-full PGSSLROOTCERT=system"},
		{"host=db sslmode=verify-ca sslrootcert='/run/my certs/ca\\'s.pem'", "", "", "PGSSLMODE=verify-ca PGSSLROOTCERT=/run/my certs/ca's.pem"},
		{"postgres://u@db/x?sslmode=verify-ca", "", "", "PGSSLMODE=verify-ca PGSSLROOTCERT=" + bundle},
		{"host = db  password='a b' sslmode= require", "", "", "PGSSLMODE=require"},
		{"postgres://u@db/x?sslmode=disable", "", "", "PGSSLMODE=disable"},
		{"postgres://u@db/x?sslmode=verify-full", "", "", "PGSSLMODE=verify-full PGSSLROOTCERT=system"},
		{"postgres://u@db/x?sslmode=verify-ca&sslrootcert=/run/ca.pem", "", "", "PGSSLMODE=verify-ca PGSSLROOTCERT=/run/ca.pem"},
		{"postgres://u@db/x?sslmode=require&sslcert=/c&sslkey=/k", "", "", "PGSSLCERT=/c PGSSLKEY=/k PGSSLMODE=require"},
		{"host=db sslmode=verify-full", "", "", "PGSSLMODE=verify-full PGSSLROOTCERT=system"},
		{"postgres://u@db/x", "require", "", "PGSSLMODE=require"},
		{"postgres://u@db/x", "", "", "PGSSLMODE=prefer"},
		{"postgres://u@db/x?sslmode=require", "", "verify-full", "PGSSLMODE=verify-full PGSSLROOTCERT=system"},
	} {
		env := map[string]string{"PGSSLMODE": tc.env, "BONFIRE_BACKUP_PGSSLMODE": tc.override}
		if got := strings.Join(backupTLSEnv(tc.url, func(k string) string { return env[k] }), " "); got != tc.want {
			t.Errorf("%s: got %q, want %q", tc.url, got, tc.want)
		}
	}
	// A private CA from the environment is kept, and the URL still wins.
	env := map[string]string{"PGSSLROOTCERT": "/run/private-ca.pem", "PGSSLCERT": "/run/env.crt"}
	getenv := func(k string) string { return env[k] }
	if got := strings.Join(backupTLSEnv("postgres://u@db/x?sslmode=verify-full", getenv), " "); got != "PGSSLCERT=/run/env.crt PGSSLMODE=verify-full PGSSLROOTCERT=/run/private-ca.pem" {
		t.Errorf("environment root certificate replaced: %q", got)
	}
	if got := strings.Join(backupTLSEnv("postgres://u@db/x?sslmode=verify-full&sslrootcert=/run/url-ca.pem", getenv), " "); got != "PGSSLCERT=/run/env.crt PGSSLMODE=verify-full PGSSLROOTCERT=/run/url-ca.pem" {
		t.Errorf("connection string root certificate did not win: %q", got)
	}
}
