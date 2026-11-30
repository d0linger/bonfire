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
		{"postgres://u@db/x?sslmode=verify-full", emptyHome, nil, "PGSSLMODE=verify-full PGSSLROOTCERT=system"},
		{"postgres://u@db/x?sslmode=verify-ca", emptyHome, nil, "PGSSLMODE=verify-ca PGSSLROOTCERT=" + bundle},
		{"postgres://u@db/x?sslmode=verify-ca&sslrootcert=/run/ca.pem", emptyHome, nil, "PGSSLMODE=verify-ca PGSSLROOTCERT=/run/ca.pem"},
		{"postgres://u@db/x?sslmode=require&sslcert=/c&sslkey=/k", emptyHome, nil, "PGSSLCERT=/c PGSSLKEY=/k PGSSLMODE=require"},
		{"postgres://u@db/x?ssl=true", emptyHome, nil, "PGSSLMODE=require"},
		{"postgres://u@db/x?ssl=true&sslmode=verify-full", emptyHome, nil, "PGSSLMODE=verify-full PGSSLROOTCERT=system"},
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
		env, service, err := backupClientTLS(tc.url, tc.home, func(k string) string { return tc.env[k] })
		if got := strings.Join(env, " "); err != nil || service != "" || got != tc.want {
			t.Errorf("%s: got %q (service %q, %v), want %q", tc.url, got, service, err, tc.want)
		}
	}
	_, service, err := backupClientTLS("postgres://u@db/x?sslmode=verify-full&sslkey=/k&sslpassword=key%20pass", emptyHome, func(string) string { return "" })
	if err != nil || service != "[bonfire]\nsslpassword=key pass\n" {
		t.Errorf("sslpassword was not kept for the service file: %q, %v", service, err)
	}
	if _, _, err = backupClientTLS("postgres://u@db/x?sslpassword=a%0Ab", emptyHome, func(string) string { return "" }); err == nil {
		t.Error("a line break in sslpassword was accepted")
	}
}

func TestStaleBackupServiceFilesAreRemoved(t *testing.T) {
	dir := t.TempDir()
	for _, name := range []string{".pgservice-123", "backup.key"} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte("x"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	removeStaleServiceFiles(dir)
	if _, err := os.Stat(filepath.Join(dir, ".pgservice-123")); !os.IsNotExist(err) {
		t.Fatal("a stale passphrase file survived worker start")
	}
	if _, err := os.Stat(filepath.Join(dir, "backup.key")); err != nil {
		t.Fatal("the backup key was removed")
	}
	if storedJournalActor("Operator") != "legacy/Operator" || storedJournalActor("service/system") != "service/system" {
		t.Fatal("journal actors are not mapped to their legacy identities")
	}
}
