package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"
)

type backupCommand struct {
	Action       string `json:"action"`
	Target       string `json:"target"`
	Name         string `json:"name"`
	Cron         string `json:"cron"`
	Days         int    `json:"days"`
	Confirmation string `json:"confirmation"`
	// Bookings and Steps belong to a schedule (backupSchedule).
	Bookings bool `json:"bookings,omitempty"`
	Steps    bool `json:"steps,omitempty"`
	// Copy is the SHA-256 of the operator's copy of the key (checkKeyCopy).
	Copy string `json:"copy,omitempty"`
}

func confirmedRestore(value string) bool { return value == "RESTORE" || value == "WIEDERHERSTELLEN" }

type backupAuthorization struct {
	backupCommand
	Password string `json:"password,omitempty"`
	OTP      string `json:"otp,omitempty"`
}

var backupTransport = &http.Transport{
	DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		path := os.Getenv("BONFIRE_BACKUP_SOCKET")
		if path == "" {
			return nil, errors.New("The backup service is disconnected.")
		}
		return (&net.Dialer{Timeout: 3 * time.Second}).DialContext(ctx, "unix", path)
	},
	ResponseHeaderTimeout: 45 * time.Second,
}

const defaultBackupUploadBytes int64 = 512 << 20
const backupUploadWindow = 15 * time.Minute

// An archive download may outlast the server's request deadlines: it gets
// the transfer window, and its deadlines move on while data still flows, so
// only a download that stalls for backupStallWindow ends early, whether the
// browser stops taking data or the worker stops sending it.
const backupDownloadWindow = 2 * time.Hour
const backupStallWindow = time.Minute

// The largest upload ceiling an operator may set: an archive and its envelope.
const maxBackupUploadBytes = archiveLimit + (64 << 20)

func backupUploadLimit() int64 {
	if value, ok := uploadLimitFrom(os.Getenv("BONFIRE_BACKUP_UPLOAD_MAX_BYTES")); ok {
		return value
	}
	return defaultBackupUploadBytes
}

// uploadLimitFrom reads an upload ceiling; checkSettings refuses one that does
// not read, where backupUploadLimit would quietly use the default.
func uploadLimitFrom(raw string) (int64, bool) {
	value, err := strconv.ParseInt(raw, 10, 64)
	return value, err == nil && value >= 36 && value <= maxBackupUploadBytes
}

func backupUploadDeadline(w http.ResponseWriter) error {
	deadline := time.Now().Add(backupUploadWindow)
	controller := http.NewResponseController(w)
	if err := controller.SetReadDeadline(deadline); err != nil {
		return err
	}
	return controller.SetWriteDeadline(deadline)
}

// backupDownload prepares w for an archive transfer. The read deadline must
// move too: the server's ReadTimeout would otherwise end the request's
// context, and with it the transfer from the worker, after 45 seconds. The
// write deadline starts a stall window from now, not from the request, as a
// passed deadline cannot be moved. A write deadline does not wait on a read,
// so stop, which ends the transfer from the worker, is called when no data
// arrives for a stall window.
func backupDownload(w http.ResponseWriter, stop context.CancelFunc) (*downloadProgress, error) {
	now := time.Now()
	until := now.Add(backupDownloadWindow)
	control := http.NewResponseController(w)
	if err := control.SetReadDeadline(until); err != nil {
		return nil, err
	}
	if err := control.SetWriteDeadline(now.Add(backupStallWindow)); err != nil {
		return nil, err
	}
	return &downloadProgress{w: w, control: control, until: until, window: backupStallWindow,
		stall: time.AfterFunc(backupStallWindow, stop)}, nil
}

type downloadProgress struct {
	w       io.Writer
	control *http.ResponseController
	until   time.Time
	window  time.Duration
	// stall ends the transfer from the worker once no block arrived for window.
	stall *time.Timer
}

func (p *downloadProgress) Write(b []byte) (int, error) {
	p.stall.Reset(p.window)
	deadline := time.Now().Add(p.window)
	if deadline.After(p.until) {
		deadline = p.until
	}
	if err := p.control.SetWriteDeadline(deadline); err != nil {
		return 0, err
	}
	return p.w.Write(b)
}

// done stops watching the transfer.
func (p *downloadProgress) done() { p.stall.Stop() }

func (a *app) registerBackup(mux *http.ServeMux) {
	for _, pattern := range []string{"GET /api/admin/backup", "POST /api/admin/backup", "GET /api/admin/backup/file", "POST /api/admin/backup/upload"} {
		mux.HandleFunc(pattern, a.proxyBackup)
	}
	// ServeMux also matches HEAD on a GET route. Only a download writes the
	// download receipt, so a request for the headers alone is refused.
	mux.HandleFunc("HEAD /api/admin/backup/file", getOnly)
}

func (a *app) proxyBackup(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if _, e := r.Cookie("bonfire_session"); e != nil || r.Header.Get("Authorization") != "" {
		http.Error(w, "A personal session is required.", 401)
		return
	}
	user, role, err := a.auth(r.Context(), r)
	if err != nil {
		http.Error(w, "Sign in again.", 401)
		return
	}
	if role != roleAdmin {
		http.Error(w, "Administrator access required.", 403)
		return
	}
	path := strings.TrimPrefix(r.URL.Path, "/api/admin/backup")
	if path == "" {
		path = "/"
	}
	ctx := r.Context()
	var output io.Writer = w
	if path == "/file" {
		var stop context.CancelFunc
		ctx, stop = context.WithCancel(ctx)
		defer stop()
		progress, err := backupDownload(w, stop)
		if err != nil {
			http.Error(w, "Cannot initialize backup download.", http.StatusInternalServerError)
			return
		}
		defer progress.done()
		output = progress
	}
	var body io.Reader
	if r.Method == "POST" {
		if path == "/upload" {
			if r.ContentLength < 36 || r.ContentLength > backupUploadLimit() {
				http.Error(w, "Send an archive with a valid length within the configured limit.", http.StatusRequestEntityTooLarge)
				return
			}
			if err := backupUploadDeadline(w); err != nil {
				http.Error(w, "Cannot initialize backup upload.", http.StatusInternalServerError)
				return
			}
			r.Body = http.MaxBytesReader(w, r.Body, r.ContentLength)
			body = r.Body
		} else {
			r.Body = http.MaxBytesReader(w, r.Body, 16<<10)
			var command backupAuthorization
			if read(r, &command) != nil {
				http.Error(w, "Invalid job.", 400)
				return
			}
			// The operator's restore admits archives of other installations
			// and belongs to the host. A browser cannot ask for it.
			if command.Action == "restore" {
				http.Error(w, "Use the operator command on the host for this restore.", http.StatusForbidden)
				return
			}
			if command.Action == "promote" {
				if !confirmedRestore(command.Confirmation) || command.Password == "" {
					http.Error(w, "Enter your password and confirm this action.", 422)
					return
				}
				verify := r.Clone(r.Context())
				var alias string
				if err = a.db.QueryRow(r.Context(), "SELECT coalesce(login_alias,name) FROM users WHERE name=$1 AND active", user).Scan(&alias); err != nil {
					http.Error(w, "Sign in again to continue.", 403)
					return
				}
				verify.SetBasicAuth(alias, command.Password)
				verify.Header.Set("X-Bonfire-OTP", command.OTP)
				if verified, checkRole, err := a.auth(r.Context(), verify); err != nil || verified != user || checkRole != roleAdmin {
					http.Error(w, "Reauthentication failed.", 403)
					return
				}
			}
			raw, err := json.Marshal(command.backupCommand)
			if err != nil {
				http.Error(w, "Invalid job.", http.StatusBadRequest)
				return
			}
			body = bytes.NewReader(raw)
		}
	}
	req, err := http.NewRequestWithContext(ctx, r.Method, "http://backup", body)
	if err != nil {
		http.Error(w, "Invalid job.", 400)
		return
	}
	req.URL.Path = path
	if path == "/upload" {
		req.ContentLength = r.ContentLength
	}
	req.URL.RawQuery = r.URL.Query().Encode()
	// Authentication and restore approval above use the live account. Only
	// its audit identity belongs in the worker's durable job history; the
	// status read records nothing and needs none.
	if r.Method != http.MethodGet || path != "/" {
		var actor string
		if err := a.db.QueryRow(r.Context(), "SELECT audit_actor_id($1)", user).Scan(&actor); err != nil {
			http.Error(w, "Could not establish backup audit identity.", http.StatusServiceUnavailable)
			return
		}
		req.Header.Set("X-Bonfire-Actor", actor)
	}
	if r.Method != http.MethodGet {
		mayStore(r.Context())
	}
	res, err := backupTransport.RoundTrip(req)
	if err != nil {
		http.Error(w, "The backup service is unreachable.", 503)
		return
	}
	defer res.Body.Close()
	var out io.Reader = res.Body
	if r.Method == http.MethodGet && path == "/" && res.StatusCode == http.StatusOK {
		raw, err := io.ReadAll(io.LimitReader(res.Body, backupStatusLimit+1))
		if err != nil {
			http.Error(w, "The backup service is unreachable.", 503)
			return
		}
		if len(raw) <= backupStatusLimit {
			w.Header().Set("Content-Type", "application/json")
			if _, err = w.Write(a.nameBackupActors(r.Context(), raw)); err != nil {
				failedRequests.Add(1)
			}
			return
		}
		// A larger status passes through as the worker sent it, with the
		// identities as stored.
		out = io.MultiReader(bytes.NewReader(raw), res.Body)
	}
	for _, k := range []string{"Content-Type", "Content-Disposition", "Content-Length"} {
		if v := res.Header.Get(k); v != "" {
			w.Header().Set(k, v)
		}
	}
	w.WriteHeader(res.StatusCode)
	// The wrapper hides the body's WriteTo, so every block passes downloadProgress.
	if _, err := io.Copy(output, struct{ io.Reader }{out}); err != nil {
		panic(http.ErrAbortHandler)
	}
}

// The proxy names the actors of a status up to this size. The worker's status
// lists at most 100 jobs, but every archive file.
const backupStatusLimit = 4 << 20

// nameBackupActors shows the account behind each requester's audit identity
// in the worker's job history, as the audit log does. An identity without an
// account, a service actor, or a status it cannot read stays as it is.
func (a *app) nameBackupActors(ctx context.Context, raw []byte) []byte {
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.UseNumber()
	var status any
	if decoder.Decode(&status) != nil {
		return raw
	}
	// Anything after the first value, valid or not, keeps the body as sent.
	if _, err := decoder.Token(); err != io.EOF {
		return raw
	}
	var ids []string
	backupActors(status, func(id string) string { ids = append(ids, id); return id })
	if len(ids) == 0 {
		return raw
	}
	rows, err := a.db.Query(ctx, "SELECT audit_actor_id(u.name),"+accountLabel+" FROM users u WHERE audit_actor_id(u.name)=ANY($1)", ids)
	if err != nil {
		return raw
	}
	defer rows.Close()
	labels := map[string]string{}
	for rows.Next() {
		var id, label string
		if rows.Scan(&id, &label) != nil {
			return raw
		}
		labels[id] = label
	}
	if rows.Err() != nil {
		return raw
	}
	backupActors(status, func(id string) string {
		if label, ok := labels[id]; ok {
			return label
		}
		return id
	})
	named, err := json.Marshal(status)
	if err != nil {
		return raw
	}
	return named
}

// backupActors replaces every "actor" value with name(value).
func backupActors(v any, name func(string) string) {
	switch value := v.(type) {
	case map[string]any:
		for key, item := range value {
			if id, ok := item.(string); ok && key == "actor" {
				value[key] = name(id)
				continue
			}
			backupActors(item, name)
		}
	case []any:
		for _, item := range value {
			backupActors(item, name)
		}
	}
}
