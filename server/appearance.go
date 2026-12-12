package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"image"
	_ "image/jpeg" // DecodeConfig reads the size of an uploaded JPEG.
	_ "image/png"  // DecodeConfig reads the size of an uploaded PNG.
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

// The sign-in screen shows a picture behind the card. It is public: anyone who
// can open the sign-in page sees it. An uploaded picture is served by its
// digest, so a browser may keep it for good and a new upload has a new address.
const signInPictureLimit = 1536 << 10

type signInPicture struct {
	Choice string `json:"choice"`
	URL    string `json:"url,omitempty"`
}

type appearanceChange struct {
	Theme   string `json:"theme"`
	Choice  string `json:"choice"`
	Picture []byte `json:"picture,omitempty"`
}

func (a *app) registerAppearance(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/appearance", route(a.appearance))
	mux.HandleFunc("GET /api/appearance/file/{digest}", a.appearanceFile)
	mux.HandleFunc("GET /api/appearance/style", a.appearanceStyle)
	mux.HandleFunc("POST /api/admin/appearance", route(a.saveAppearance))
}

func (a *app) appearance(ctx context.Context, _ http.ResponseWriter, _ *http.Request) (any, error) {
	return signInPictures(ctx, a.db)
}

// signInPictures gives the picture of each theme. Without a choice the
// built-in line drawing is shown.
func signInPictures(ctx context.Context, db interface {
	Query(context.Context, string, ...any) (pgx.Rows, error)
}) (map[string]signInPicture, error) {
	result := map[string]signInPicture{"light": builtInPicture("linie", "light"), "dark": builtInPicture("linie", "dark")}
	rows, err := db.Query(ctx, "SELECT theme,choice,coalesce(encode(digest,'hex'),'') FROM sign_in_pictures")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var theme, choice, digest string
		if err := rows.Scan(&theme, &choice, &digest); err != nil {
			return nil, err
		}
		switch choice {
		case "none":
			result[theme] = signInPicture{Choice: choice}
		case "upload":
			result[theme] = signInPicture{Choice: choice, URL: "/api/appearance/file/" + digest}
		default:
			result[theme] = builtInPicture(choice, theme)
		}
	}
	return result, rows.Err()
}

func builtInPicture(choice, theme string) signInPicture {
	return signInPicture{Choice: choice, URL: "/backdrops/" + choice + "-" + theme + ".webp"}
}

// Only the addresses the server itself gives a picture may reach the stylesheet.
var pictureAddress = regexp.MustCompile(`^/(?:backdrops|api/appearance/file)/[\w.-]+$`)

// appearanceStyle is the stylesheet the page links in its head. It names each
// theme's picture before the page is first drawn, so a reload never shows the
// built-in drawing first and the chosen picture only once a script has asked.
// It is asked for again on every load and answered "not modified" while the
// choice stays the same.
func (a *app) appearanceStyle(w http.ResponseWriter, r *http.Request) {
	pictures, err := signInPictures(r.Context(), a.db)
	if err != nil {
		// Without the answer the stylesheet's own default applies.
		route(func(context.Context, http.ResponseWriter, *http.Request) (any, error) { return nil, err })(w, r)
		return
	}
	var css strings.Builder
	css.WriteString(":root{")
	for _, theme := range []string{"light", "dark"} {
		value := "none"
		if address := pictures[theme].URL; pictureAddress.MatchString(address) {
			value = `url("` + address + `")`
		}
		css.WriteString("--backdrop-" + theme + ":" + value + ";")
	}
	css.WriteString("}\n")
	body := []byte(css.String())
	sum := sha256.Sum256(body)
	h := w.Header()
	h.Set("Content-Type", "text/css; charset=utf-8")
	h.Set("Cache-Control", "no-cache")
	h.Set("ETag", `"`+hex.EncodeToString(sum[:12])+`"`)
	http.ServeContent(w, r, "", time.Time{}, bytes.NewReader(body))
}

func (a *app) appearanceFile(w http.ResponseWriter, r *http.Request) {
	digest, err := hex.DecodeString(r.PathValue("digest"))
	if err != nil || len(digest) != sha256.Size {
		http.NotFound(w, r)
		return
	}
	var kind string
	var picture []byte
	err = a.db.QueryRow(r.Context(), `SELECT f.mime,f.picture FROM sign_in_picture_files f
		WHERE f.digest=$1 AND EXISTS(SELECT FROM sign_in_pictures p WHERE p.digest=f.digest)`, digest).Scan(&kind, &picture)
	if errors.Is(err, pgx.ErrNoRows) {
		http.NotFound(w, r)
		return
	}
	if err != nil {
		// The shared handler counts the failure and logs it with the ID the
		// answer carries.
		route(func(context.Context, http.ResponseWriter, *http.Request) (any, error) { return nil, err })(w, r)
		return
	}
	w.Header().Set("Content-Type", kind)
	w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	w.Header().Set("ETag", `"`+hex.EncodeToString(digest)+`"`)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
	w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
	http.ServeContent(w, r, "", time.Time{}, bytes.NewReader(picture))
}

func (a *app) saveAppearance(ctx context.Context, _ http.ResponseWriter, r *http.Request) (any, error) {
	var change appearanceChange
	if err := read(r, &change); err != nil {
		return nil, err
	}
	if change.Theme != "light" && change.Theme != "dark" {
		return nil, fail("Choose the light or the dark theme.")
	}
	var kind string
	switch change.Choice {
	case "none", "linie", "flaechig":
		if len(change.Picture) != 0 {
			return nil, fail("Only a picture of your own is uploaded.")
		}
	case "upload":
		var err error
		if kind, err = signInPictureType(change.Picture); err != nil {
			return nil, err
		}
	default:
		return nil, fail("Choose one of the offered pictures.")
	}
	tx, err := a.db.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(context.Background())
	actor, err := accountManager(ctx, tx, r, true)
	if err != nil {
		return nil, err
	}
	// Keeps two administrators' changes apart, so neither removes a picture the
	// other one has just chosen.
	if _, err = tx.Exec(ctx, "SELECT pg_advisory_xact_lock(hashtextextended('sign-in-pictures',0))"); err != nil {
		return nil, err
	}
	var digest []byte
	if kind != "" {
		sum := sha256.Sum256(change.Picture)
		digest = sum[:]
		if _, err = tx.Exec(ctx, "INSERT INTO sign_in_picture_files(digest,mime,picture) VALUES($1,$2,$3) ON CONFLICT (digest) DO NOTHING", digest, kind, change.Picture); err != nil {
			return nil, err
		}
	}
	if _, err = tx.Exec(ctx, `INSERT INTO sign_in_pictures(theme,choice,digest) VALUES($1,$2,$3)
		ON CONFLICT (theme) DO UPDATE SET choice=EXCLUDED.choice,digest=EXCLUDED.digest,changed_at=now()`, change.Theme, change.Choice, digest); err != nil {
		return nil, err
	}
	if _, err = tx.Exec(ctx, "DELETE FROM sign_in_picture_files f WHERE NOT EXISTS(SELECT FROM sign_in_pictures p WHERE p.digest=f.digest)"); err != nil {
		return nil, err
	}
	// The journal names an uploaded picture by its full digest, which the
	// change record masks like every value outside the audit's allow list.
	subject := change.Theme + " · " + change.Choice
	if digest != nil {
		subject += " · " + hex.EncodeToString(digest)
	}
	if _, err = tx.Exec(ctx, "INSERT INTO audit(username,action,subject) VALUES($1,'Anmeldebild geändert',$2)", actor, subject); err != nil {
		return nil, err
	}
	// Read back before the commit: once it has committed, the change must not
	// be reported as failed.
	result, err := signInPictures(ctx, tx)
	if err != nil {
		return nil, err
	}
	return result, tx.Commit(ctx)
}

// signInPictureType accepts a WebP, JPEG or PNG picture of a size that fills
// a screen. Only the header is read: the browser decodes the picture, never
// the server.
func signInPictureType(picture []byte) (string, error) {
	if len(picture) == 0 {
		return "", fail("Choose a picture.")
	}
	if len(picture) > signInPictureLimit {
		return "", fail("The picture is larger than 1.5 MB.")
	}
	kind := http.DetectContentType(picture)
	var width, height int
	switch kind {
	case "image/webp":
		width, height = webpSize(picture)
	case "image/jpeg", "image/png":
		if config, _, err := image.DecodeConfig(bytes.NewReader(picture)); err == nil {
			width, height = config.Width, config.Height
		}
	default:
		return "", fail("Upload a WebP, JPEG or PNG picture.")
	}
	if width < 960 || height < 540 || width > 4096 || height > 4096 {
		return "", fail("Use a picture of at least 960 × 540 and at most 4096 × 4096 pixels.")
	}
	return kind, nil
}

// webpSize reads the canvas size from the first chunk of a WebP file: the
// extended header, a lossy key frame or a lossless image. It gives zero for
// anything else.
func webpSize(b []byte) (width, height int) {
	if len(b) < 30 || string(b[8:12]) != "WEBP" {
		return 0, 0
	}
	p := b[20:]
	switch string(b[12:16]) {
	case "VP8X":
		return 1 + (int(p[4]) | int(p[5])<<8 | int(p[6])<<16), 1 + (int(p[7]) | int(p[8])<<8 | int(p[9])<<16)
	case "VP8 ":
		if p[3] == 0x9d && p[4] == 0x01 && p[5] == 0x2a {
			return int(binary.LittleEndian.Uint16(p[6:8]) & 0x3fff), int(binary.LittleEndian.Uint16(p[8:10]) & 0x3fff)
		}
	case "VP8L":
		if p[0] == 0x2f {
			bits := binary.LittleEndian.Uint32(p[1:5])
			return int(bits&0x3fff) + 1, int(bits>>14&0x3fff) + 1
		}
	}
	return 0, 0
}
