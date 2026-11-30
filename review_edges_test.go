package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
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
