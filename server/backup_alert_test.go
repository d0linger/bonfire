package main

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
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
		"port out of range":  {"BONFIRE_BACKUP_ALERT_URL": "https://ntfy.example:65536/backup"},
		"port zero":          {"BONFIRE_BACKUP_ALERT_URL": "https://ntfy.example:0/backup"},
		"unknown format":     {"BONFIRE_BACKUP_ALERT_URL": "https://ntfy.example/backup", "BONFIRE_BACKUP_ALERT_FORMAT": "slack"},
		"token without url":  {"BONFIRE_BACKUP_ALERT_TOKEN": "tk_x"},
		"format without url": {"BONFIRE_BACKUP_ALERT_FORMAT": "gotify"},
		"token with newline": {"BONFIRE_BACKUP_ALERT_URL": "https://ntfy.example/backup", "BONFIRE_BACKUP_ALERT_TOKEN": "tk_a\nb"},
		"token with space":   {"BONFIRE_BACKUP_ALERT_URL": "https://ntfy.example/backup", "BONFIRE_BACKUP_ALERT_TOKEN": "tk a"},
	} {
		if _, err := backupAlertFrom(alertSettings(values)); err == nil {
			t.Errorf("%s: accepted", name)
		}
		if err := checkSettings(alertSettings(values), true); err == nil {
			t.Errorf("%s: the worker would start", name)
		}
		if _, err := backupAlertFrom(alertSettings(values)); err != nil && strings.Contains(err.Error(), "tk_") {
			t.Errorf("%s: the error shows the token", name)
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
	title, message := backupAlertText("backup", "s3", "failed", at)
	if !strings.Contains(message, "S3") || !strings.Contains(message, "04.03.2026 um 05:06") {
		t.Fatalf("message: %q", message)
	}
	for _, r := range title {
		if r > 127 {
			t.Fatalf("the title is sent as a header and must be ASCII: %q", title)
		}
	}

	// Every job the worker starts is named, and an unknown one still reads.
	for _, c := range [][3]string{
		{"probe", "upload", "hochgeladenen Sicherung"},
		{"test", "s3", "Verbindungstest zum S3-Speicher"},
		{"probe", "", "Der Wiederherstellungstest ist"},
		{"promote", "upload", "Eine Wiederherstellung"},
		{"other", "x", "Ein Sicherungsauftrag"},
	} {
		if _, text := backupAlertText(c[0], c[1], "failed", at); !strings.Contains(text, c[2]) {
			t.Errorf("%s %s: %q", c[0], c[1], text)
		}
	}

	// A job that did its main work is not reported as failed.
	noted, text := backupAlertText("backup", "local", "warning", at)
	if noted == title || strings.Contains(noted+text, "fehlgeschlagen") || !strings.Contains(text, "mit einem Hinweis") {
		t.Errorf("warning: %q %q", noted, text)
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

// A job the worker left running is reported once startup marks it failed,
// with the time it began; a worker without alerts stays silent.
func TestBackupAlertInterrupted(t *testing.T) {
	var mu sync.Mutex
	var got []string
	// A slow answer: the alerts are counted only once each send has ended.
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		time.Sleep(200 * time.Millisecond)
		mu.Lock()
		got = append(got, string(body))
		mu.Unlock()
	}))
	defer server.Close()
	began := time.Date(2026, 5, 6, 7, 8, 0, 0, time.UTC)
	b := &backupWorker{alert: &backupAlert{url: server.URL, format: "ntfy", client: server.Client()}}
	again := began.Add(15 * time.Minute)
	b.state.Last = map[string]backupHealth{"s3": {Outcome: "failed", LastAttempt: &began, RetryAt: &again}, "probe": {Outcome: "failed"}}
	// Startup saves the failed state right after, so the sends have ended.
	b.alertInterrupted([]string{"s3", "probe"})
	mu.Lock()
	defer mu.Unlock()
	sort.Strings(got)
	if len(got) != 2 || !strings.HasPrefix(got[0], "Der Wiederherstellungstest ist") || !strings.Contains(got[1], "S3-Speicher ist am 06.05.2026 um 07:08") || !strings.HasSuffix(got[1], "Nächster Versuch um 07:23 UTC.") || strings.Contains(got[0], "Nächster") {
		t.Fatalf("alerts: %q", got)
	}
	quiet := &backupWorker{}
	quiet.alertInterrupted([]string{"local"})
}

func TestBackupHeartbeat(t *testing.T) {
	if beat, err := backupHeartbeatFrom(alertSettings(nil)); beat != nil || err != nil {
		t.Fatalf("no address: heartbeat %v, error %v", beat, err)
	}
	for name, raw := range map[string]string{
		"plain http":      "http://hc.example/ping/x",
		"user in address": "https://user:secret@hc.example/ping/x",
		"no host":         "https:///ping/x",
		"fragment":        "https://hc.example/ping/x#y",
		"port only":       "https://:8443/ping",
		"port too high":   "https://hc.example:65536/ping/x",
	} {
		values := map[string]string{"BONFIRE_BACKUP_HEARTBEAT_URL": raw}
		if _, err := backupHeartbeatFrom(alertSettings(values)); err == nil {
			t.Errorf("%s: accepted", name)
		}
		if err := checkSettings(alertSettings(values), true); err == nil {
			t.Errorf("%s: the worker would start", name)
		}
	}
	var calls atomic.Int32
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		// The body itself, also one streamed without a declared length.
		if body, _ := io.ReadAll(io.LimitReader(r.Body, 1)); r.Method != http.MethodGet || len(body) > 0 {
			t.Errorf("the heartbeat sent %s with a body", r.Method)
		}
		if r.URL.Path == "/moved" {
			http.Redirect(w, r, "/elsewhere", http.StatusFound)
		}
	}))
	defer server.Close()
	beat, err := backupHeartbeatFrom(alertSettings(map[string]string{"BONFIRE_BACKUP_HEARTBEAT_URL": server.URL + "/ping"}))
	if err != nil {
		t.Fatal(err)
	}
	// The test server's certificate, with the redirect policy the setting installed.
	policy := beat.client.CheckRedirect
	beat.client = server.Client()
	beat.client.Timeout = 10 * time.Second
	beat.client.CheckRedirect = policy
	if err := beat.ping(); err != nil || calls.Load() != 1 {
		t.Fatalf("ping: %v after %d calls", err, calls.Load())
	}
	beat.url = server.URL + "/moved"
	if err := beat.ping(); err == nil || calls.Load() != 2 || strings.Contains(err.Error(), server.URL) {
		t.Fatalf("a redirect counts as a failure without the address: %v after %d calls", err, calls.Load())
	}
}
