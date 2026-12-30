package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"github.com/jackc/pgx/v5"
	"strconv"
	"unicode/utf8"
)

func attachmentValid(o op) error {
	v := o.Data
	if !attachmentNameFits(v.Filename) {
		return fail("The file name is too long.")
	}
	size, err := strconv.Atoi(v.Fields["size"])
	digest := v.Fields["sha256"]
	// Whether a correction may name no file is told by the stored one (keepFile).
	unnamed := o.Kind == "attachment" && o.Base > 0 && v.File == "" && digest == ""
	if !unnamed && (digest != "" || o.Kind == "attachment-file" || v.File == "") {
		expected, e := hex.DecodeString(digest)
		if e != nil || len(expected) != 32 || size <= 0 || size > 4<<20 || err != nil {
			return errUnnamedFile
		}
	}
	if o.Kind == "attachment-file" {
		rev, err := strconv.ParseInt(v.Fields["revision"], 10, 64)
		if err != nil || rev < 1 || v.Reference == "" || o.Target != countKey("file", v.Reference, v.Fields["revision"]) || o.Base != 0 || v.File == "" {
			return fail("This file does not belong to a valid document revision.")
		}
	}
	if v.File == "" {
		return nil
	}
	b, err := base64.StdEncoding.DecodeString(v.File)
	if err != nil {
		return errReceiptFile
	}
	if err = receiptFile(b); err != nil {
		return err
	}
	actual := sha256.Sum256(b)
	expected, _ := hex.DecodeString(digest)
	if digest != "" && (!bytes.Equal(actual[:], expected) || len(b) != size) {
		return fail("The file size or checksum differs.")
	}
	return nil
}

var errReceiptFile = fail("Attach a PDF, JPEG or PNG file of up to 4 MiB.")

// receiptFile accepts what a supporting document may be: of a readable size
// and a type that its first bytes show.
func receiptFile(b []byte) error {
	if len(b) > 4<<20 || !(bytes.HasPrefix(b, []byte("%PDF-")) || bytes.HasPrefix(b, []byte{0xff, 0xd8, 0xff}) || bytes.HasPrefix(b, []byte{137, 80, 78, 71, 13, 10, 26, 10})) {
		return errReceiptFile
	}
	return nil
}

func attachmentMetadataMatches(size, digest string, fields map[string]string) bool {
	storedSize, e1 := strconv.Atoi(size)
	incomingSize, e2 := strconv.Atoi(fields["size"])
	storedDigest, e3 := hex.DecodeString(digest)
	incomingDigest, e4 := hex.DecodeString(fields["sha256"])
	return e1 == nil && e2 == nil && storedSize > 0 && storedSize == incomingSize && e3 == nil && e4 == nil && len(storedDigest) == sha256.Size && bytes.Equal(storedDigest, incomingDigest)
}

var errUnnamedFile = fail("The document size and SHA-256 checksum are required.")

// keepFile leaves a corrected document its file: a correction that names the
// file already stored need not send it again, nor one of a document stored
// without a checksum, which names none. Any other file follows on its own
// (attachBody).
func keepFile(ctx context.Context, tx pgx.Tx, d device, o *op) error {
	var digest, size string
	var stored bool
	err := tx.QueryRow(ctx, `SELECT coalesce(data->'Fields'->>'sha256',''),coalesce(data->'Fields'->>'size',''),coalesce(data->>'File','')<>''
		FROM entries WHERE event=$1 AND id=$2 AND kind='attachment'`, d.Event, o.Target).Scan(&digest, &size, &stored)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	if o.Data.Fields["sha256"] == "" {
		if digest != "" || !stored {
			return errUnnamedFile
		}
	} else if !attachmentMetadataMatches(size, digest, o.Data.Fields) {
		return nil
	}
	return tx.QueryRow(ctx, "SELECT coalesce(data->>'File','') FROM entries WHERE event=$1 AND id=$2", d.Event, o.Target).Scan(&o.Data.File)
}

func attachBody(ctx context.Context, tx pgx.Tx, d device, o op) (string, error) {
	var owner, day, digest, file, size string
	var revision int64
	v := o.Data
	err := tx.QueryRow(ctx, `SELECT data->'Fields'->>'uploadDevice',data->>'Date',data->'Fields'->>'sha256',coalesce(data->>'File',''),coalesce(data->'Fields'->>'size',''),revision FROM entries WHERE event=$1 AND id=$2 AND kind='attachment' AND data->'Fields'->>'sha256' IS NOT NULL`, d.Event, v.Reference).Scan(&owner, &day, &digest, &file, &size, &revision)
	if errors.Is(err, pgx.ErrNoRows) {
		return "Konflikt", nil
	}
	if err != nil {
		return "", err
	}
	if !attachmentMetadataMatches(size, digest, v.Fields) || owner != d.ID || day != v.Date || strconv.FormatInt(revision, 10) != v.Fields["revision"] {
		return "Konflikt", nil
	}
	if file != "" && file != v.File {
		return "Konflikt", nil
	}
	_, err = tx.Exec(ctx, "UPDATE entries SET data=jsonb_set(data,'{File}',to_jsonb($3::text)) WHERE event=$1 AND id=$2", d.Event, v.Reference, v.File)
	return "Übernommen", err
}

// fileMissing is said where a document's file has not arrived yet. The device
// that holds it sends it to this very document, so that one has to stay.
const fileMissing = "At least one supporting document still needs to be uploaded."

func completeAttachments(rows []row) error {
	for _, r := range rows {
		if r.Kind == "attachment" && r.Data.File == "" {
			return fail(fileMissing)
		}
	}
	return nil
}

// attachmentNameFits limits a supporting document's file name to 255
// characters, the limit of common file systems, whatever its UTF-8 length.
// web/evidence.js applies the same limit before an upload is queued.
func attachmentNameFits(name string) bool {
	return utf8.RuneCountInString(name) <= 255
}
