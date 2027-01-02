package main

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"encoding/hex"
	"io"
	"mime"
	"net/http"
	"os"
	"path"
	"strconv"
	"strings"
	"sync"
	"time"
)

// staticFiles serves the built web files. Every answer says "no-cache" with an
// ETag of the file's content, so a browser asks again on each load and gets a
// short "not modified" while the file is unchanged, and the new script at once
// after an update. Text is sent compressed to browsers that accept gzip.
// A file is read again when its time or size changes, as after a rebuild.
type staticFiles struct {
	root  *os.Root
	mu    sync.Mutex
	files map[string]*staticFile
}

type staticFile struct {
	mod        time.Time
	size       int64
	kind, etag string
	body, gz   []byte
}

// The largest file the server holds in memory; the built files are far smaller.
const staticLimit = 32 << 20

func newStaticFiles(dir string) (*staticFiles, error) {
	root, err := os.OpenRoot(dir)
	if err != nil {
		return nil, err
	}
	return &staticFiles{root: root, files: map[string]*staticFile{}}, nil
}

// Close lets go of the folder, which Windows otherwise keeps locked.
func (s *staticFiles) Close() error { return s.root.Close() }

func (s *staticFiles) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	name := path.Clean("/" + r.URL.Path)
	switch name {
	case "/":
		name = "/index.html"
	case "/beleg":
		// What opens behind a link that asks for a receipt (receipt_requests.go).
		name = "/receipt-link.html"
	}
	f, err := s.load(strings.TrimPrefix(name, "/"))
	if err != nil {
		http.NotFound(w, r)
		return
	}
	h := w.Header()
	h.Set("Content-Type", f.kind)
	h.Set("Cache-Control", "no-cache")
	body, etag := f.body, f.etag
	if f.gz != nil {
		h.Add("Vary", "Accept-Encoding")
		if acceptsGzip(r.Header.Get("Accept-Encoding")) {
			// The compressed copy is another representation with its own tag.
			body, etag = f.gz, strings.TrimSuffix(f.etag, `"`)+`-gz"`
			h.Set("Content-Encoding", "gzip")
		}
	}
	h.Set("ETag", etag)
	// ServeContent answers a matching If-None-Match with 304, HEAD and ranges.
	http.ServeContent(w, r, name, f.mod, bytes.NewReader(body))
}

// load returns the file as it is on disk now, read again only when it changed.
// Directories and anything outside the folder are not served.
func (s *staticFiles) load(name string) (*staticFile, error) {
	info, err := s.root.Stat(name)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() || info.Size() > staticLimit {
		return nil, os.ErrNotExist
	}
	s.mu.Lock()
	cached := s.files[name]
	s.mu.Unlock()
	if cached != nil && cached.mod.Equal(info.ModTime()) && cached.size == info.Size() {
		return cached, nil
	}
	file, err := s.root.Open(name)
	if err != nil {
		return nil, err
	}
	defer func() { _ = file.Close() }()
	body, err := io.ReadAll(io.LimitReader(file, staticLimit+1))
	if err != nil {
		return nil, err
	}
	if len(body) > staticLimit {
		return nil, os.ErrNotExist
	}
	sum := sha256.Sum256(body)
	f := &staticFile{mod: info.ModTime(), size: info.Size(), body: body, etag: `"` + hex.EncodeToString(sum[:12]) + `"`, kind: staticType(name, body)}
	if compressible(f.kind) && len(body) > 1024 {
		var packed bytes.Buffer
		zw, _ := gzip.NewWriterLevel(&packed, gzip.BestCompression)
		if _, err := zw.Write(body); err == nil && zw.Close() == nil && packed.Len() < len(body) {
			f.gz = packed.Bytes()
		}
	}
	s.mu.Lock()
	s.files[name] = f
	s.mu.Unlock()
	return f, nil
}

func staticType(name string, body []byte) string {
	ext := path.Ext(name)
	// Browsers expect the web app manifest under its own type.
	if ext == ".webmanifest" {
		return "application/manifest+json"
	}
	if kind := mime.TypeByExtension(ext); kind != "" {
		return kind
	}
	return http.DetectContentType(body)
}

func compressible(kind string) bool {
	kind, _, _ = strings.Cut(kind, ";")
	return strings.HasPrefix(kind, "text/") || strings.HasSuffix(kind, "javascript") ||
		strings.HasSuffix(kind, "json") || kind == "image/svg+xml"
}

// acceptsGzip reads Accept-Encoding: an explicit gzip with a weight above
// zero, or else a wildcard above zero; an explicit gzip;q=0 refuses it even
// where a wildcard would allow it.
func acceptsGzip(header string) bool {
	wildcard := false
	for part := range strings.SplitSeq(header, ",") {
		coding, params, _ := strings.Cut(strings.TrimSpace(part), ";")
		coding = strings.ToLower(strings.TrimSpace(coding))
		if coding != "gzip" && coding != "*" {
			continue
		}
		weight := 1.0
		if value, ok := strings.CutPrefix(strings.TrimSpace(params), "q="); ok {
			if q, err := strconv.ParseFloat(strings.TrimSpace(value), 64); err == nil {
				weight = q
			}
		}
		if coding == "gzip" {
			return weight > 0
		}
		wildcard = weight > 0
	}
	return wildcard
}
