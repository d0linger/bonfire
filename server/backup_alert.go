package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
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
	if err != nil || !plainHTTPS(u) {
		return nil, errors.New("BONFIRE_BACKUP_ALERT_URL must be an https address without a user name or password")
	}
	switch format {
	case "":
		format = "ntfy"
	case "ntfy", "gotify":
	default:
		return nil, errors.New("BONFIRE_BACKUP_ALERT_FORMAT must be ntfy or gotify")
	}
	// The token travels in a header, so it is printable ASCII without spaces.
	token := strings.TrimSpace(get("BONFIRE_BACKUP_ALERT_TOKEN"))
	for _, c := range token {
		if c < '!' || c > '~' {
			return nil, errors.New("BONFIRE_BACKUP_ALERT_TOKEN may hold only visible ASCII characters")
		}
	}
	return &backupAlert{
		url:    u.String(),
		format: format,
		token:  token,
		client: &http.Client{
			Timeout: 10 * time.Second,
			CheckRedirect: func(*http.Request, []*http.Request) error {
				return http.ErrUseLastResponse
			},
		},
	}, nil
}

// backupAlertText words a job that failed or ended with a warning for the
// operator; the brigade reads German.
func backupAlertText(action, target, outcome string, at time.Time) (string, string) {
	what := map[string]string{
		"backup local": "Die Sicherung auf den lokalen Speicher",
		"backup s3":    "Die Kopie in den S3-Speicher",
		"probe local":  "Der Wiederherstellungstest",
		"probe s3":     "Der Wiederherstellungstest aus S3",
		"probe upload": "Der Wiederherstellungstest einer hochgeladenen Sicherung",
		"probe":        "Der Wiederherstellungstest",
		"test s3":      "Der Verbindungstest zum S3-Speicher",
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
	title, ended := "BONFIRE: Sicherung fehlgeschlagen", "fehlgeschlagen"
	if outcome == "warning" {
		title, ended = "BONFIRE: Hinweis zur Sicherung", "mit einem Hinweis zu Ende gegangen"
	}
	return title, subject + " ist am " + at.UTC().Format("02.01.2006 um 15:04") + " UTC " + ended + ". Details unter Verwaltung › Backup."
}

// backupRetryNote says when a failed scheduled backup is repeated, or that its
// repeats failed too.
func backupRetryNote(retry int, again *time.Time) string {
	switch {
	case again != nil:
		return " Nächster Versuch um " + again.UTC().Format("15:04") + " UTC."
	case retry == 1:
		return " Auch eine Wiederholung ist fehlgeschlagen."
	case retry > 1:
		return fmt.Sprintf(" Auch %d Wiederholungen sind fehlgeschlagen.", retry)
	}
	return ""
}

// backupCaughtUpAlert says that a repeat succeeded after the failure told before.
func backupCaughtUpAlert(target string, at time.Time) (string, string) {
	what := "Die Sicherung auf den lokalen Speicher"
	if target == "s3" {
		what = "Die Kopie in den S3-Speicher"
	}
	return "BONFIRE: Sicherung nachgeholt", what + " ist am " + at.UTC().Format("02.01.2006 um 15:04") + " UTC gelungen, nachdem ein Versuch davor fehlgeschlagen war."
}

// backupKeyAlert says that jobs wait for the archives' key (tellKey).
func backupKeyAlert() (string, string) {
	return "BONFIRE: Sicherungen angehalten", "Der Schlüssel der Sicherungen fehlt, ist beschädigt oder gehört nicht zu den vorhandenen Archiven. Bis die richtige Kopie eingespielt ist, laufen keine Sicherungen und keine Wiederherstellung. Details unter Verwaltung › Backup."
}

// alertInterrupted reports the jobs a stopped worker left running, which
// startup has just marked as failed, as each failed job reports itself. It
// returns once every send has ended, before the failed state is saved: a
// worker stopped after that would not see the jobs as interrupted again.
func (b *backupWorker) alertInterrupted(keys []string) {
	if b.alert == nil {
		return
	}
	var sends sync.WaitGroup
	defer sends.Wait()
	for _, key := range keys {
		action, target := "backup", key
		if key == "probe" {
			action, target = "probe", ""
		}
		at, last := backupNow(), b.state.Last[key]
		if last.LastAttempt != nil {
			at = *last.LastAttempt
		}
		title, message := backupAlertText(action, target, "failed", at)
		message += backupRetryNote(0, last.RetryAt)
		alert := b.alert
		sends.Go(func() {
			if err := alert.send(title, message); err != nil {
				log.Printf("Backup alert not delivered: %v", err)
			}
		})
	}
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

// backupHeartbeat calls the address in BONFIRE_BACKUP_HEARTBEAT_URL after
// every successful backup. A dead-man check such as healthchecks.io or an
// Uptime Kuma push monitor then alerts when the calls stop, which also
// catches a worker that is stopped or never runs its schedule. The call
// carries nothing but the request itself: no archive name, no figures.
type backupHeartbeat struct {
	url    string
	client *http.Client
}

// backupHeartbeatFrom reads the setting; nil, nil means it is off.
func backupHeartbeatFrom(get func(string) string) (*backupHeartbeat, error) {
	raw := strings.TrimSpace(get("BONFIRE_BACKUP_HEARTBEAT_URL"))
	if raw == "" {
		return nil, nil
	}
	u, err := url.Parse(raw)
	if err != nil || !plainHTTPS(u) {
		return nil, errors.New("BONFIRE_BACKUP_HEARTBEAT_URL must be an https address without a user name or password")
	}
	return &backupHeartbeat{
		url: u.String(),
		client: &http.Client{
			Timeout: 10 * time.Second,
			CheckRedirect: func(*http.Request, []*http.Request) error {
				return http.ErrUseLastResponse
			},
		},
	}, nil
}

// ping makes the call; the error never contains the address.
func (h *backupHeartbeat) ping() error {
	resp, err := h.client.Get(h.url) // #nosec G107 G704 -- the operator sets the address in BONFIRE_BACKUP_HEARTBEAT_URL; requests never carry it from users.
	if err != nil {
		return errors.New("the heartbeat service is unreachable")
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
	if resp.StatusCode < 200 || resp.StatusCode > 299 {
		return fmt.Errorf("the heartbeat service answered %d", resp.StatusCode)
	}
	return nil
}

// plainHTTPS: an https address with a host, a port the network takes if one
// is named, and no user name, password or fragment.
func plainHTTPS(u *url.URL) bool {
	if u.Scheme != "https" || u.Hostname() == "" || u.User != nil || u.Fragment != "" {
		return false
	}
	if p := u.Port(); p != "" {
		n, err := strconv.Atoi(p)
		return err == nil && n >= 1 && n <= 65535
	}
	return true
}
