package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"image"
	"image/jpeg"
	"image/png"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func encodedPicture(t *testing.T, width, height int, encode func(*bytes.Buffer, image.Image) error) []byte {
	t.Helper()
	var b bytes.Buffer
	if err := encode(&b, image.NewGray(image.Rect(0, 0, width, height))); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

func pngPicture(t *testing.T, width, height int) []byte {
	return encodedPicture(t, width, height, func(b *bytes.Buffer, m image.Image) error { return png.Encode(b, m) })
}

// webpHeader builds the start of a WebP file with the first chunk given; only
// the header is read, so the rest is padding.
func webpHeader(chunk string, payload []byte) []byte {
	b := append([]byte("RIFF\x00\x00\x00\x00WEBP"+chunk+"\x00\x00\x00\x00"), payload...)
	return append(b, make([]byte, 64)...)
}

func vp8x(width, height int) []byte {
	p := make([]byte, 10)
	w, h := width-1, height-1
	p[4], p[5], p[6] = byte(w), byte(w>>8), byte(w>>16)
	p[7], p[8], p[9] = byte(h), byte(h>>8), byte(h>>16)
	return webpHeader("VP8X", p)
}

func vp8(width, height int) []byte {
	p := []byte{0, 0, 0, 0x9d, 0x01, 0x2a, 0, 0, 0, 0}
	binary.LittleEndian.PutUint16(p[6:], uint16(width))
	binary.LittleEndian.PutUint16(p[8:], uint16(height))
	return webpHeader("VP8 ", p)
}

func vp8l(width, height int) []byte {
	p := make([]byte, 5)
	p[0] = 0x2f
	binary.LittleEndian.PutUint32(p[1:], uint32(width-1)|uint32(height-1)<<14)
	return webpHeader("VP8L", p)
}

func TestSignInPictureType(t *testing.T) {
	for _, tc := range []struct {
		name    string
		picture []byte
		kind    string
	}{
		{"PNG", pngPicture(t, 960, 540), "image/png"},
		{"JPEG", encodedPicture(t, 1280, 720, func(b *bytes.Buffer, m image.Image) error { return jpeg.Encode(b, m, nil) }), "image/jpeg"},
		{"extended WebP", vp8x(2560, 1440), "image/webp"},
		{"lossy WebP", vp8(1920, 1080), "image/webp"},
		{"lossless WebP", vp8l(4096, 2304), "image/webp"},
		{"empty", nil, ""},
		{"too large", append(pngPicture(t, 960, 540), make([]byte, signInPictureLimit)...), ""},
		{"too small", pngPicture(t, 959, 540), ""},
		{"too low", vp8x(1920, 539), ""},
		{"too wide", vp8x(4097, 1440), ""},
		{"too tall", vp8l(1920, 4097), ""},
		{"lossy WebP without key frame", webpHeader("VP8 ", make([]byte, 10)), ""},
		{"lossless WebP without signature", webpHeader("VP8L", make([]byte, 5)), ""},
		{"unreadable PNG", []byte("\x89PNG\r\n\x1a\n" + strings.Repeat("\x00", 40)), ""},
		{"SVG", []byte(`<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="1080"></svg>`), ""},
		{"GIF", []byte("GIF89a" + strings.Repeat("\x00", 40)), ""},
	} {
		kind, err := signInPictureType(tc.picture)
		if kind != tc.kind || (err == nil) != (tc.kind != "") {
			t.Errorf("%s: got %q, %v", tc.name, kind, err)
		}
		var p problem
		if err != nil && (!errors.As(err, &p) || p.code != 422) {
			t.Errorf("%s: %v is no input error", tc.name, err)
		}
	}
	if w, h := webpSize([]byte("RIFF")); w != 0 || h != 0 {
		t.Fatal("A truncated WebP has no size.")
	}
	if w, h := webpSize(webpHeader("ALPH", make([]byte, 10))); w != 0 || h != 0 {
		t.Fatal("An unknown first chunk has no size.")
	}
}

func TestSignInPictures(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	mux := http.NewServeMux()
	a.registerAppearance(mux)
	pictures := func() map[string]signInPicture {
		t.Helper()
		out, err := f.request(t.Context(), a.appearance, "/api/appearance", nil)
		if err != nil {
			t.Fatal(err)
		}
		return out.(map[string]signInPicture)
	}
	file := func(path string, header http.Header) *httptest.ResponseRecorder {
		t.Helper()
		r := httptest.NewRequest("GET", path, nil)
		for k, v := range header {
			r.Header[k] = v
		}
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		return w
	}
	refused := func(body appearanceChange, code int) {
		t.Helper()
		before := f.snapshot()
		_, err := f.request(t.Context(), a.saveAppearance, "/api/admin/appearance", body)
		var p problem
		if !errors.As(err, &p) || p.code != code {
			t.Fatalf("%+v: expected %d, got %v", body.Choice, code, err)
		}
		after := f.snapshot()
		for name, was := range before {
			if after[name] != was {
				t.Fatalf("A refused change altered %s", name)
			}
		}
	}

	// Without a choice both themes show the built-in line drawing.
	if got := pictures(); got["light"] != (signInPicture{"linie", "/backdrops/linie-light.webp"}) || got["dark"] != (signInPicture{"linie", "/backdrops/linie-dark.webp"}) {
		t.Fatalf("Unexpected default: %+v", got)
	}
	// The stylesheet in the page's head names the same pictures before the
	// first paint, and answers "not modified" while they stay the same.
	style := func(want string) {
		t.Helper()
		got := file("/api/appearance/style", nil)
		if got.Code != 200 || got.Body.String() != want || got.Header().Get("Content-Type") != "text/css; charset=utf-8" || got.Header().Get("Cache-Control") != "no-cache" {
			t.Fatalf("Stylesheet: %d %q %v", got.Code, got.Body.String(), got.Header())
		}
		if again := file("/api/appearance/style", http.Header{"If-None-Match": {got.Header().Get("ETag")}}); again.Code != http.StatusNotModified {
			t.Fatalf("An unchanged stylesheet is sent again: %d", again.Code)
		}
	}
	style(`:root{--backdrop-light:url("/backdrops/linie-light.webp");--backdrop-dark:url("/backdrops/linie-dark.webp");}` + "\n")

	picture := pngPicture(t, 960, 540)
	sum := sha256.Sum256(picture)
	address := "/api/appearance/file/" + hex.EncodeToString(sum[:])
	saved := f.atomic(a.saveAppearance, "/api/admin/appearance", appearanceChange{Theme: "light", Choice: "upload", Picture: picture}).(map[string]signInPicture)
	if saved["light"] != (signInPicture{"upload", address}) || saved["dark"].Choice != "linie" || pictures()["light"].URL != address {
		t.Fatalf("Upload not shown: %+v", saved)
	}
	style(`:root{--backdrop-light:url("` + address + `");--backdrop-dark:url("/backdrops/linie-dark.webp");}` + "\n")
	served := file(address, nil)
	if served.Code != 200 || !bytes.Equal(served.Body.Bytes(), picture) {
		t.Fatalf("Picture not served: %d", served.Code)
	}
	for header, want := range map[string]string{
		"Content-Type": "image/png", "Cache-Control": "public, max-age=31536000, immutable",
		"X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
		"Cross-Origin-Resource-Policy": "same-origin", "ETag": `"` + hex.EncodeToString(sum[:]) + `"`,
	} {
		if got := served.Header().Get(header); got != want {
			t.Errorf("%s: %q", header, got)
		}
	}
	if got := file(address, http.Header{"If-None-Match": {served.Header().Get("ETag")}}); got.Code != http.StatusNotModified {
		t.Fatalf("A known picture is sent again: %d", got.Code)
	}
	for _, path := range []string{"/api/appearance/file/abc", "/api/appearance/file/" + strings.Repeat("0", 64)} {
		if got := file(path, nil); got.Code != http.StatusNotFound {
			t.Fatalf("%s: %d", path, got.Code)
		}
	}
	// The audit journal names the change and the picture's full digest, never the picture.
	if f.value("SELECT count(*) FROM audit WHERE action='Anmeldebild geändert' AND subject=$1 AND username='leitung'", "light · upload · "+hex.EncodeToString(sum[:])) != "1" {
		t.Fatal("The change is not in the audit journal.")
	}
	if f.value("SELECT count(*) FROM audit WHERE entity_type='sign_in_pictures'") != "1" {
		t.Fatal("The row change is not in the audit journal.")
	}
	if f.value("SELECT count(*) FROM audit WHERE strpos(coalesce(changes::text,''),$1)>0", hex.EncodeToString(picture[:64])) != "0" {
		t.Fatal("The picture reached the audit journal.")
	}

	// The same picture for the dark theme is stored once; a built-in drawing
	// for the light theme keeps it, and no picture at all removes it.
	f.atomic(a.saveAppearance, "/api/admin/appearance", appearanceChange{Theme: "dark", Choice: "upload", Picture: picture})
	f.atomic(a.saveAppearance, "/api/admin/appearance", appearanceChange{Theme: "light", Choice: "flaechig"})
	if f.value("SELECT count(*) FROM sign_in_picture_files") != "1" || file(address, nil).Code != 200 {
		t.Fatal("A picture still in use was removed.")
	}
	saved = f.atomic(a.saveAppearance, "/api/admin/appearance", appearanceChange{Theme: "dark", Choice: "none"}).(map[string]signInPicture)
	if saved["light"] != (signInPicture{"flaechig", "/backdrops/flaechig-light.webp"}) || saved["dark"] != (signInPicture{Choice: "none"}) {
		t.Fatalf("Unexpected choice: %+v", saved)
	}
	if f.value("SELECT count(*) FROM sign_in_picture_files") != "0" || file(address, nil).Code != http.StatusNotFound {
		t.Fatal("A picture no longer in use was kept.")
	}
	style(`:root{--backdrop-light:url("/backdrops/flaechig-light.webp");--backdrop-dark:none;}` + "\n")

	refused(appearanceChange{Theme: "blue", Choice: "linie"}, 422)
	refused(appearanceChange{Theme: "light", Choice: "photo"}, 422)
	refused(appearanceChange{Theme: "light", Choice: "linie", Picture: picture}, 422)
	refused(appearanceChange{Theme: "light", Choice: "upload", Picture: []byte("<svg/>")}, 422)
	reader, cookie := "picture-reader-"+uuid(), secret()
	f.value("INSERT INTO users(name,password,role) VALUES($1,'unused','Write') RETURNING name", reader)
	f.value("INSERT INTO sessions(token,username,expires) VALUES($1,$2,now()+interval '1 hour') RETURNING username", hash(cookie), reader)
	f.cookie = cookie
	refused(appearanceChange{Theme: "light", Choice: "linie"}, 403)
	if pictures()["dark"].Choice != "none" {
		t.Fatal("Anyone may see the sign-in pictures.")
	}
}
