package main

import (
	"strings"
	"testing"
)

// The settings Compose passes by default start both services; each wrong
// value is named, all of them at once.
func TestSettingsAreCheckedAtStart(t *testing.T) {
	settings := func(values map[string]string) func(string) string {
		return func(name string) string { return values[name] }
	}
	defaults := map[string]string{
		"BONFIRE_WEBAUTHN_ORIGIN":         "http://localhost:8137",
		"BONFIRE_BACKUP_UPLOAD_MAX_BYTES": "536870912",
		"BONFIRE_S3_USE_SSL":              "true",
	}
	for _, worker := range []bool{false, true} {
		if err := checkSettings(settings(defaults), worker); err != nil {
			t.Fatalf("defaults refused (worker %v): %v", worker, err)
		}
		if err := checkSettings(settings(nil), worker); err != nil {
			t.Fatalf("empty settings refused (worker %v): %v", worker, err)
		}
	}
	if err := checkSettings(settings(map[string]string{"BONFIRE_WEBAUTHN_ORIGIN": "https://bonfire.example.org"}), false); err != nil {
		t.Fatalf("a public origin was refused: %v", err)
	}
	wrong := map[string]string{
		"BONFIRE_WEBAUTHN_ORIGIN":         "http://bonfire.example.org/app",
		"BONFIRE_BACKUP_UPLOAD_MAX_BYTES": "512MB",
		"BONFIRE_S3_USE_SSL":              "yes",
		"BONFIRE_BACKUP_OPERATOR_ONLY":    "1",
		"BONFIRE_S3_ENDPOINT":             "s3.example.org",
	}
	app := checkSettings(settings(wrong), false)
	worker := checkSettings(settings(wrong), true)
	if app == nil || worker == nil {
		t.Fatal("wrong settings started a service")
	}
	for _, name := range []string{"BONFIRE_WEBAUTHN_ORIGIN", "BONFIRE_BACKUP_UPLOAD_MAX_BYTES"} {
		if !strings.Contains(app.Error(), name) {
			t.Errorf("the app's refusal does not name %s: %v", name, app)
		}
	}
	for _, name := range []string{"BONFIRE_BACKUP_UPLOAD_MAX_BYTES", "BONFIRE_S3_USE_SSL", "BONFIRE_BACKUP_OPERATOR_ONLY", "BONFIRE_S3_ACCESS_KEY"} {
		if !strings.Contains(worker.Error(), name) {
			t.Errorf("the worker's refusal does not name %s: %v", name, worker)
		}
	}
	if strings.Contains(worker.Error(), "WEBAUTHN") || strings.Contains(app.Error(), "S3_USE_SSL") {
		t.Errorf("a service checked the other's settings: app %v; worker %v", app, worker)
	}
	if _, ok := uploadLimitFrom("35"); ok {
		t.Error("an upload limit below an archive header passed")
	}
}
