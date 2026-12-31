package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"mime"
	"net/http"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"
)

var issuedFormats = map[string]string{
	"pdf":  "application/pdf",
	"docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
}

// issuedDocument hands out one file of an issued document, byte for byte as it
// was archived. A workspace is read without them (withoutAnyFile).
func (a *app) issuedDocument(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	q := r.URL.Query()
	format := q.Get("format")
	number, body, err := a.issuedContent(r, q.Get("event"), q.Get("id"), format)
	if err != nil {
		route(func(context.Context, http.ResponseWriter, *http.Request) (any, error) { return nil, err })(w, r)
		return
	}
	name := "Original " + strconv.FormatInt(number, 10) + "." + format
	w.Header().Set("Content-Type", issuedFormats[format])
	w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": name}))
	w.Header().Set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
	http.ServeContent(w, r, name, time.Time{}, bytes.NewReader(body))
}

// issuedContent reads it as the workspace's own reading would show it: a
// donation's document only to who may see the donor (projectData).
func (a *app) issuedContent(r *http.Request, event, id, format string) (int64, []byte, error) {
	if issuedFormats[format] == "" {
		return 0, nil, fail("Invalid input.")
	}
	ctx := r.Context()
	tx, err := a.db.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return 0, nil, err
	}
	defer tx.Rollback(ctx)
	d, err := workspaceAccess(ctx, tx, r, event, true)
	if err != nil {
		return 0, nil, err
	}
	var v data
	err = tx.QueryRow(ctx, "SELECT data FROM entries WHERE event=$1 AND id=$2 AND kind='original'", event, id).Scan(&v)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, nil, problem{404, "This document is unavailable."}
	}
	if err != nil {
		return 0, nil, err
	}
	projectData(&v, "original", d)
	file := v.PDF
	if format == "docx" {
		file = v.DOCX
	}
	if file == "" {
		return 0, nil, problem{403, "A document profile is required to access this original."}
	}
	body, err := base64.StdEncoding.DecodeString(file)
	if err != nil {
		return 0, nil, err
	}
	return v.Number, body, tx.Commit(ctx)
}
