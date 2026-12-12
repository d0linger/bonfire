package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// backupAlert sends a short push message when a backup job fails, to an ntfy
// topic or a Gotify server the operator names in BONFIRE_BACKUP_ALERT_URL. It
// is off unless that is set, and it is the worker's only outbound connection
// besides the S3 store.
//   - The address must be https and carry no user name or password; an access
//     token goes in BONFIRE_BACKUP_ALERT_TOKEN, so it stays out of the address.
//   - The message names the job, its target and the time: no archive names,
//     error texts or personal data.
//   - A redirect is not followed, and a message that cannot be delivered is
//     logged without the address.
type backupAlert struct {
	url    string
	format string // ntfy or gotify
	token  string
	client *http.Client
}

// backupAlertFrom reads the alert settings; nil, nil means alerts are off.
func backupAlertFrom(get func(string) string) (*backupAlert, error) {
	raw := strings.TrimSpace(get("BONFIRE_BACKUP_ALERT_URL"))
	format := strings.TrimSpace(get("BONFIRE_BACKUP_ALERT_FORMAT"))
	if raw == "" {
		if format != "" || get("BONFIRE_BACKUP_ALERT_TOKEN") != "" {
			return nil, errors.New("BONFIRE_BACKUP_ALERT_FORMAT and BONFIRE_BACKUP_ALERT_TOKEN need BONFIRE_BACKUP_ALERT_URL")
		}
		return nil, nil
	}
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.Host == "" || u.User != nil || u.Fragment != "" {
		return nil, errors.New("BONFIRE_BACKUP_ALERT_URL must be an https address without a user name or password")
	}
	switch format {
	case "":
		format = "ntfy"
	case "ntfy", "gotify":
	default:
		return nil, errors.New("BONFIRE_BACKUP_ALERT_FORMAT must be ntfy or gotify")
	}
	return &backupAlert{
		url:    u.String(),
		format: format,
		token:  strings.TrimSpace(get("BONFIRE_BACKUP_ALERT_TOKEN")),
		client: &http.Client{
			Timeout: 10 * time.Second,
			CheckRedirect: func(*http.Request, []*http.Request) error {
				return http.ErrUseLastResponse
			},
		},
	}, nil
}

// backupAlertText words a failed job for the operator; the brigade reads German.
func backupAlertText(action, target string, at time.Time) (string, string) {
	what := map[string]string{
		"backup local": "Die Sicherung auf den lokalen Speicher",
		"backup s3":    "Die Kopie in den S3-Speicher",
		"probe local":  "Der Wiederherstellungstest",
		"probe s3":     "Der Wiederherstellungstest aus S3",
		"probe probe":  "Der Wiederherstellungstest",
		"restore":      "Eine Wiederherstellung",
		"promote":      "Eine Wiederherstellung",
	}
	subject, ok := what[action+" "+target]
	if !ok {
		subject, ok = what[action]
	}
	if !ok {
		subject = "Ein Sicherungsauftrag"
	}
	return "BONFIRE: Sicherung fehlgeschlagen",
		subject + " ist am " + at.UTC().Format("02.01.2006 um 15:04") + " UTC fehlgeschlagen. Details unter Verwaltung › Systemstatus."
}

// send delivers one message; the error never contains the address.
func (a *backupAlert) send(title, message string) error {
	var body io.Reader
	contentType := "text/plain; charset=utf-8"
	if a.format == "gotify" {
		payload, err := json.Marshal(map[string]any{"title": title, "message": message, "priority": 8})
		if err != nil {
			return err
		}
		body, contentType = bytes.NewReader(payload), "application/json"
	} else {
		body = strings.NewReader(message)
	}
	req, err := http.NewRequest(http.MethodPost, a.url, body)
	if err != nil {
		return errors.New("the alert address cannot be used")
	}
	req.Header.Set("Content-Type", contentType)
	if a.format == "ntfy" {
		// ntfy takes the title from a header, so it stays plain ASCII.
		req.Header.Set("Title", title)
		req.Header.Set("Priority", "high")
		req.Header.Set("Tags", "warning")
		if a.token != "" {
			req.Header.Set("Authorization", "Bearer "+a.token)
		}
	} else if a.token != "" {
		req.Header.Set("X-Gotify-Key", a.token)
	}
	resp, err := a.client.Do(req) // #nosec G704 -- the operator sets the address in BONFIRE_BACKUP_ALERT_URL; requests never carry it from users.
	if err != nil {
		return errors.New("the alert service is unreachable")
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
	if resp.StatusCode < 200 || resp.StatusCode > 299 {
		return fmt.Errorf("the alert service answered %d", resp.StatusCode)
	}
	return nil
}
