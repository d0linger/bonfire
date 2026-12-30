package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"mime"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
)

var evidenceExtensions = map[string][]string{
	"application/pdf": {".pdf"},
	"image/jpeg":      {".jpg", ".jpeg"},
	"image/png":       {".png"},
}

// evidenceFilename keeps the stored name for recognition but always ends it in
// an extension matching the detected type, so the name cannot choose a handler.
func evidenceFilename(name, kind string) string {
	name = strings.TrimSpace(strings.Map(func(r rune) rune {
		if r < 32 || r == 127 || r == '/' || r == '\\' {
			return -1
		}
		return r
	}, name))
	for len(name) > 120 || !utf8.ValidString(name) {
		_, size := utf8.DecodeLastRuneInString(name)
		name = name[:len(name)-max(size, 1)]
	}
	if name == "" {
		name = "Receipt"
	}
	lower := strings.ToLower(name)
	for _, ext := range evidenceExtensions[kind] {
		if strings.HasSuffix(lower, ext) {
			return name
		}
	}
	return name + evidenceExtensions[kind][0]
}

// The booking view also requires the explicit booking link. The document
// register can download any attachment in the authorized workspace by revision.
func (a *app) bookingEvidence(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	q := r.URL.Query()
	register := r.URL.Path == "/api/attachment"
	var revision int64
	if register || q.Has("revision") {
		var err error
		revision, err = strconv.ParseInt(q.Get("revision"), 10, 64)
		if err != nil || revision <= 0 {
			http.Error(w, "Select a current attachment revision.", http.StatusBadRequest)
			return
		}
	}
	filename, body, err := a.attachmentContent(r, q.Get("event"), q.Get("booking"), q.Get("file"), revision, register)
	if err != nil {
		route(func(context.Context, http.ResponseWriter, *http.Request) (any, error) { return nil, err })(w, r)
		return
	}
	disposition := "inline"
	if register || q.Get("download") == "1" {
		disposition = "attachment"
	}
	sendEvidence(w, r, filename, body, disposition)
}

// sendEvidence answers with a stored receipt: only a type that a browser
// shows, told by its content, and in a page of its own that can load nothing.
func sendEvidence(w http.ResponseWriter, r *http.Request, filename string, body []byte, disposition string) {
	kind := http.DetectContentType(body)
	if kind != "application/pdf" && kind != "image/jpeg" && kind != "image/png" {
		http.Error(w, "This file format cannot be opened.", http.StatusUnsupportedMediaType)
		return
	}
	filename = evidenceFilename(filename, kind)
	w.Header().Set("Content-Type", kind)
	w.Header().Set("Content-Disposition", mime.FormatMediaType(disposition, map[string]string{"filename": filename}))
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
	http.ServeContent(w, r, filename, time.Time{}, bytes.NewReader(body))
}

func (a *app) attachmentContent(r *http.Request, event, booking, file string, revision int64, register bool) (string, []byte, error) {
	ctx := r.Context()
	tx, err := a.db.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return "", nil, err
	}
	defer tx.Rollback(ctx)
	if _, err := workspaceAccess(ctx, tx, r, event, true); err != nil {
		return "", nil, err
	}
	var name, encoded string
	err = tx.QueryRow(ctx, `SELECT coalesce(nullif(f.data->>'Filename',''),'Receipt'),f.data->>'File'
		FROM entries f
		WHERE f.event=$1 AND f.id=$2 AND f.kind='attachment' AND coalesce(f.data->>'File','')<>''
		AND ($5::bigint=0 OR f.revision=$5) AND ($6 OR EXISTS(
			SELECT FROM entries b WHERE b.event=f.event AND b.id=f.data->>'Reference' AND b.id=$3 AND b.kind=ANY($4)))`,
		event, file, booking, money, revision, register).Scan(&name, &encoded)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", nil, problem{404, "This supporting file is unavailable."}
	}
	if err != nil {
		return "", nil, err
	}
	body, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil {
		return "", nil, err
	}
	return name, body, tx.Commit(ctx)
}
