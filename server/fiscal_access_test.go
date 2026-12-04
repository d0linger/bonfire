package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
)

// Each fiscal handler admits the caller before it decodes the body. Run an
// independent fixture transaction at that boundary, without timing or sleeps.
type fiscalRequestBody struct {
	io.Reader
	beforeDecode func()
}

func (body *fiscalRequestBody) Read(p []byte) (int, error) {
	if body.beforeDecode != nil {
		body.beforeDecode()
		body.beforeDecode = nil
	}
	return body.Reader.Read(p)
}

func TestFiscalWritesRevalidateAdmittedCredentials(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	year := fiscalYear{Name: "Fiscal authority", Starts: "2123-01-01", Ends: "2123-12-31"}
	for _, test := range []struct {
		name, path string
		endpoint   endpoint
		body       any
	}{
		{"year", "/api/years", a.years, year},
		{"event", "/api/events", a.events, event{Name: "Fiscal authority", Starts: year.Starts, Ends: year.Ends, Year: uuid()}},
		{"assignment", "/api/years/assign", a.assignYear, map[string]string{"Event": uuid(), "Year": uuid()}},
	} {
		t.Run(test.name, func(t *testing.T) {
			raw, err := json.Marshal(test.body)
			if err != nil {
				t.Fatal(err)
			}
			for _, method := range []string{"session", "basic"} {
				t.Run(method, func(t *testing.T) {
					var auditCount string
					body := &fiscalRequestBody{Reader: bytes.NewReader(raw), beforeDecode: func() {
						if method == "session" {
							f.value("DELETE FROM sessions WHERE token=$1 RETURNING 'removed'", hash(f.cookie))
						} else {
							f.value("UPDATE users SET account_revision=account_revision+1 WHERE name='leitung' RETURNING 'rotated'")
						}
						auditCount = f.value("SELECT count(*)::text FROM audit")
					}}
					r := httptest.NewRequestWithContext(t.Context(), http.MethodPost, test.path, body)
					if method == "session" {
						f.cookie = secret()
						f.value("INSERT INTO sessions(token,username,expires) VALUES($1,'leitung',now()+interval '1 hour') RETURNING 'admitted'", hash(f.cookie))
						r.AddCookie(&http.Cookie{Name: "bonfire_session", Value: f.cookie})
					} else {
						r.SetBasicAuth("leitung", os.Getenv("BONFIRE_ADMIN_PASSWORD"))
					}
					_, err := test.endpoint(t.Context(), httptest.NewRecorder(), r)
					var p problem
					if auditCount == "" || !errors.As(err, &p) || p.code != http.StatusUnauthorized {
						t.Fatalf("expected rejection after credentials changed, got %v", err)
					}
					if f.value("SELECT count(*)::text FROM audit") != auditCount {
						t.Fatal("a rejected fiscal write added audit records")
					}
				})
			}
		})
	}
	raw, err := json.Marshal(year)
	if err != nil {
		t.Fatal(err)
	}
	r := httptest.NewRequestWithContext(t.Context(), http.MethodPost, "/api/years", bytes.NewReader(raw))
	r.SetBasicAuth("leitung", os.Getenv("BONFIRE_ADMIN_PASSWORD"))
	if _, err := a.years(t.Context(), httptest.NewRecorder(), r); err != nil {
		t.Fatalf("current Basic credentials could not create the year: %v", err)
	}
}
