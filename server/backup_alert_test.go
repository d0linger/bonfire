package main

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func alertSettings(values map[string]string) func(string) string {
	return func(name string) string { return values[name] }
}

func TestBackupAlertSettings(t *testing.T) {
	if alert, err := backupAlertFrom(alertSettings(nil)); alert != nil || err != nil {
		t.Fatalf("no address: alert %v, error %v", alert, err)
	}
	for name, values := range map[string]map[string]string{
		"plain http":         {"BONFIRE_BACKUP_ALERT_URL": "http://ntfy.example/backup"},
		"user in address":    {"BONFIRE_BACKUP_ALERT_URL": "https://user:secret@ntfy.example/backup"},
		"no host":            {"BONFIRE_BACKUP_ALERT_URL": "https:///backup"},
		"fragment":           {"BONFIRE_BACKUP_ALERT_URL": "https://ntfy.example/backup#x"},
		"unknown format":     {"BONFIRE_BACKUP_ALERT_URL": "https://ntfy.example/backup", "BONFIRE_BACKUP_ALERT_FORMAT": "slack"},
		"token without url":  {"BONFIRE_BACKUP_ALERT_TOKEN": "tk_x"},
		"format without url": {"BONFIRE_BACKUP_ALERT_FORMAT": "gotify"},
	} {
		if _, err := backupAlertFrom(alertSettings(values)); err == nil {
			t.Errorf("%s: accepted", name)
		}
		if err := checkSettings(alertSettings(values), true); err == nil {
			t.Errorf("%s: the worker would start", name)
		}
	}
	alert, err := backupAlertFrom(alertSettings(map[string]string{"BONFIRE_BACKUP_ALERT_URL": " https://ntfy.example/backup "}))
	if err != nil || alert.format != "ntfy" || alert.url != "https://ntfy.example/backup" {
		t.Fatalf("ntfy by default: %+v, %v", alert, err)
	}
}

func TestBackupAlertDelivery(t *testing.T) {
	var got struct {
		path, contentType, title, auth, key string
		body                                []byte
	}
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got.path, got.contentType = r.URL.Path, r.Header.Get("Content-Type")
		got.title, got.auth, got.key = r.Header.Get("Title"), r.Header.Get("Authorization"), r.Header.Get("X-Gotify-Key")
		got.body, _ = io.ReadAll(r.Body)
		if r.URL.Path == "/moved" {
			http.Redirect(w, r, "/elsewhere", http.StatusFound)
		}
	}))
	defer server.Close()
	at := time.Date(2026, 3, 4, 5, 6, 0, 0, time.UTC)
	title, message := backupAlertText("backup", "s3", at)
	if !strings.Contains(message, "S3") || !strings.Contains(message, "04.03.2026 um 05:06") {
		t.Fatalf("message: %q", message)
	}
	for _, r := range title {
		if r > 127 {
			t.Fatalf("the title is sent as a header and must be ASCII: %q", title)
		}
	}

	ntfy := &backupAlert{url: server.URL + "/backup", format: "ntfy", token: "tk_n", client: server.Client()}
	if err := ntfy.send(title, message); err != nil {
		t.Fatal(err)
	}
	if got.path != "/backup" || string(got.body) != message || got.title != title || got.auth != "Bearer tk_n" || !strings.HasPrefix(got.contentType, "text/plain") {
		t.Fatalf("ntfy request: %+v", got)
	}

	gotify := &backupAlert{url: server.URL + "/message", format: "gotify", token: "tk_g", client: server.Client()}
	if err := gotify.send(title, message); err != nil {
		t.Fatal(err)
	}
	var payload map[string]any
	if err := json.Unmarshal(got.body, &payload); err != nil || payload["title"] != title || payload["message"] != message || got.key != "tk_g" || got.auth != "" {
		t.Fatalf("gotify request: %+v %v", got, payload)
	}

	// A redirect is reported, not followed.
	moved, _ := backupAlertFrom(alertSettings(map[string]string{"BONFIRE_BACKUP_ALERT_URL": server.URL + "/moved"}))
	moved.client.Transport = server.Client().Transport
	if err := moved.send(title, message); err == nil || strings.Contains(err.Error(), server.URL) {
		t.Fatalf("redirect: %v", err)
	}
	// An unreachable service is reported without its address.
	gone := &backupAlert{url: "https://127.0.0.1:1/secret-topic", format: "ntfy", client: &http.Client{Timeout: time.Second}}
	if err := gone.send(title, message); err == nil || strings.Contains(err.Error(), "secret-topic") {
		t.Fatalf("unreachable: %v", err)
	}
}
