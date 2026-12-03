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

func backupUploadLimit() int64 {
	if value, err := strconv.ParseInt(os.Getenv("BONFIRE_BACKUP_UPLOAD_MAX_BYTES"), 10, 64); err == nil &&
		value >= 36 && value <= archiveLimit+(64<<20) {
		return value
	}
	return defaultBackupUploadBytes
}

func backupUploadDeadline(w http.ResponseWriter) error {
	deadline := time.Now().Add(backupUploadWindow)
	controller := http.NewResponseController(w)
	if err := controller.SetReadDeadline(deadline); err != nil {
		return err
	}
	return controller.SetWriteDeadline(deadline)
}

func (a *app) registerBackup(mux *http.ServeMux) {
	for _, pattern := range []string{"GET /api/admin/backup", "POST /api/admin/backup", "GET /api/admin/backup/file", "POST /api/admin/backup/upload"} {
		mux.HandleFunc(pattern, a.proxyBackup)
	}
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
				http.Error(w, "Invalid backup command", http.StatusBadRequest)
				return
			}
			body = bytes.NewReader(raw)
		}
	}
	req, err := http.NewRequestWithContext(r.Context(), r.Method, "http://backup", body)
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
	res, err := backupTransport.RoundTrip(req)
	if err != nil {
		http.Error(w, "The backup service is unreachable.", 503)
		return
	}
	defer res.Body.Close()
	for _, k := range []string{"Content-Type", "Content-Disposition", "Content-Length"} {
		if v := res.Header.Get(k); v != "" {
			w.Header().Set(k, v)
		}
	}
	w.WriteHeader(res.StatusCode)
	if _, err := io.Copy(w, res.Body); err != nil {
		panic(http.ErrAbortHandler)
	}
}
