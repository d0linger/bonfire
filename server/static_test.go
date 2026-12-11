package main

import (
	"compress/gzip"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestStaticFilesRevalidateAndCompress(t *testing.T) {
	dir := t.TempDir()
	script := strings.Repeat("console.log('synthetic');\n", 200)
	for name, body := range map[string]string{
		"index.html":           "<!doctype html><title>Test</title>",
		"app.js":               script,
		"manifest.webmanifest": `{"name":"Test"}`,
		"sub/inner.txt":        "inner",
	} {
		full := filepath.Join(dir, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(full), 0o750); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(full, []byte(body), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	web, err := newStaticFiles(dir)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = web.Close() })
	get := func(target string, header map[string]string) *http.Response {
		req := httptest.NewRequest(http.MethodGet, target, nil)
		for k, v := range header {
			req.Header.Set(k, v)
		}
		rec := httptest.NewRecorder()
		web.ServeHTTP(rec, req)
		return rec.Result()
	}

	page := get("/", nil)
	if page.StatusCode != http.StatusOK || page.Header.Get("Cache-Control") != "no-cache" || page.Header.Get("ETag") == "" {
		t.Fatalf("index: %d %v", page.StatusCode, page.Header)
	}
	plain := get("/app.js", nil)
	tag := plain.Header.Get("ETag")
	if plain.Header.Get("Content-Encoding") != "" || !strings.Contains(plain.Header.Get("Vary"), "Accept-Encoding") {
		t.Fatalf("plain script: %v", plain.Header)
	}
	if again := get("/app.js", map[string]string{"If-None-Match": tag}); again.StatusCode != http.StatusNotModified {
		t.Fatalf("unchanged script answered %d", again.StatusCode)
	}
	packed := get("/app.js", map[string]string{"Accept-Encoding": "br, gzip"})
	if packed.Header.Get("Content-Encoding") != "gzip" || packed.Header.Get("ETag") == tag {
		t.Fatalf("gzip: %v", packed.Header)
	}
	zr, err := gzip.NewReader(packed.Body)
	if err != nil {
		t.Fatal(err)
	}
	if body, _ := io.ReadAll(zr); string(body) != script {
		t.Fatal("the compressed script differs")
	}
	if refused := get("/app.js", map[string]string{"Accept-Encoding": "gzip;q=0"}); refused.Header.Get("Content-Encoding") != "" {
		t.Fatal("gzip sent although refused")
	}
	for header, want := range map[string]bool{
		"gzip": true, "*": true, "br": false, "gzip;q=0": false,
		"*;q=1, gzip;q=0": false, "gzip;q=0, *": false, "br, *;q=0.5": true, "*;q=0": false,
	} {
		if got := acceptsGzip(header); got != want {
			t.Fatalf("Accept-Encoding %q: gzip %v, want %v", header, got, want)
		}
	}
	if kind := get("/manifest.webmanifest", nil).Header.Get("Content-Type"); kind != "application/manifest+json" {
		t.Fatalf("manifest type %q", kind)
	}
	for _, target := range []string{"/sub", "/sub/", "/missing.js", "/../static.go"} {
		if got := get(target, nil).StatusCode; got != http.StatusNotFound {
			t.Fatalf("%s answered %d", target, got)
		}
	}

	// A rebuilt file is served at once, with a new tag.
	later := time.Now().Add(time.Minute)
	if err := os.WriteFile(filepath.Join(dir, "app.js"), []byte("console.log('new');"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(filepath.Join(dir, "app.js"), later, later); err != nil {
		t.Fatal(err)
	}
	changed := get("/app.js", map[string]string{"If-None-Match": tag})
	if body, _ := io.ReadAll(changed.Body); changed.StatusCode != http.StatusOK || string(body) != "console.log('new');" {
		t.Fatalf("rebuilt script: %d %q", changed.StatusCode, body)
	}
}
