package main

import (
	"bytes"
	"compress/gzip"
	"context"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
)

// A workspace is read without the files of its issued documents; each is handed out on its own, to
// whoever could read it with the workspace, as it was archived.
func TestIssuedDocumentsOnTheirOwn(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	const day = "2349-05-02"
	call := func(fn endpoint, path string, body any) any {
		t.Helper()
		out, err := f.request(t.Context(), fn, path, body)
		if err != nil {
			t.Fatal(path, err)
		}
		return out
	}
	year := call(a.years, "/api/years", fiscalYear{Name: "Synthetic originals", Starts: "2349-01-01", Ends: "2349-12-31"}).(fiscalYear)
	ledger := f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", year.ID)
	fair := call(a.events, "/api/events", event{Name: "Synthetic fair", Year: year.ID, Starts: day, Ends: day}).(event).ID
	receipted := func(space string) string {
		t.Helper()
		bought := op{ID: uuid(), Target: uuid(), Kind: "expense", Data: data{Label: "Synthetic hoses", Date: day, Amount: amount(8750), Method: "Bar"}}
		receipt, filed := receiptOps(bought.Target, day, "a receipt")
		call(a.syncEvent, "/api/online?event="+space, request{Ops: append([]op{bought}, filed...)})
		return receipt
	}
	issued := func(space, id, note, pdf, docx string) {
		t.Helper()
		if _, err := f.owner.Exec(t.Context(), `INSERT INTO entries(event,id,revision,device,kind,data) SELECT $1,$2,1,(SELECT device FROM entries WHERE event=$1 LIMIT 1),'original',
			jsonb_build_object('Label','Synthetic original','Number',4711,'Date',$3::text,'Note',$4::text,'PDF',$5::text,'DOCX',$6::text)`,
			space, id, day, note, base64.StdEncoding.EncodeToString([]byte(pdf)), base64.StdEncoding.EncodeToString([]byte(docx))); err != nil {
			t.Fatal(err)
		}
	}
	receipt := receipted(ledger)
	issued(ledger, "original:bill", `{"profile":"invoice_a4"}`, "%PDF-the bill", "PK-the bill")
	issued(ledger, "original:donation", `{"profile":"donation_lfk_a6"}`, "%PDF-the donation", "PK-the donation")
	issued(ledger, "original:half", `{"profile":"invoice_a4"}`, "%PDF-half", "")

	reader := secret()
	for statement, args := range map[string][]any{
		"INSERT INTO sessions(token,username,expires) VALUES($1,$2,now()+interval '1 hour')": {hash(reader), f.value("INSERT INTO users(name,password,role) VALUES('synthetic-reader','unused','Read') RETURNING name")},
		"INSERT INTO grants_event(event,username) VALUES($1,'synthetic-reader')":             {ledger},
	} {
		if _, err := f.owner.Exec(t.Context(), statement, args...); err != nil {
			t.Fatal(err)
		}
	}
	send := func(cookie, method, path string, body any, headers map[string]string, handler http.HandlerFunc) *httptest.ResponseRecorder {
		t.Helper()
		raw, err := json.Marshal(body)
		if err != nil {
			t.Fatal(err)
		}
		r := httptest.NewRequestWithContext(t.Context(), method, path, bytes.NewReader(raw))
		r.AddCookie(&http.Cookie{Name: "bonfire_session", Value: cookie})
		for name, value := range headers {
			r.Header.Set(name, value)
		}
		w := httptest.NewRecorder()
		handler(w, r)
		return w
	}
	online := packed(route(a.syncEvent))
	read := func(cookie string, headers map[string]string, q request) map[string]data {
		t.Helper()
		w := send(cookie, "POST", "/api/online?event="+ledger, q, headers, online)
		var out struct{ Entries []row }
		if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil || w.Code != 200 {
			t.Fatal(w.Code, err)
		}
		found := map[string]data{}
		for _, r := range out.Entries {
			found[r.ID] = r.Data
		}
		return found
	}
	light := map[string]string{"X-Bonfire-Attachments": "metadata", "X-Bonfire-Originals": "metadata"}
	donor := map[string]string{"X-Bonfire-Attachments": "metadata", "X-Bonfire-Originals": "metadata", "X-Bonfire-Donor": "true"}

	got := read(f.cookie, light, request{})
	for id, there := range map[string]bool{"original:bill": true, "original:donation": false, "original:half": false, receipt: true} {
		if v := got[id]; v.PDF != "" || v.DOCX != "" || v.File != "" || v.FileAvailable != there {
			t.Errorf("%s as read: file %t, want %t, bytes %d", id, v.FileAvailable, there, len(v.PDF)+len(v.DOCX)+len(v.File))
		}
	}
	if v := got["original:donation"]; v.Note != "A document profile is required to access this original." || v.Label == "" {
		t.Errorf("the donation's document tells %q", v.Note)
	}
	if v := read(f.cookie, donor, request{})["original:donation"]; !v.FileAvailable || v.PDF != "" || !strings.Contains(v.Note, "donation") {
		t.Errorf("with reporting data the donation's document is not there: %+v", v)
	}
	// A page opened before the update holds the documents themselves, and so does the evidence export.
	for name, v := range map[string]data{
		"an earlier page":     read(f.cookie, map[string]string{"X-Bonfire-Attachments": "metadata"}, request{})["original:bill"],
		"a script":            read(f.cookie, nil, request{})["original:bill"],
		"the evidence export": read(f.cookie, light, request{EvidenceSnapshot: true})["original:bill"],
	} {
		if v.PDF != base64.StdEncoding.EncodeToString([]byte("%PDF-the bill")) || v.DOCX != base64.StdEncoding.EncodeToString([]byte("PK-the bill")) || v.FileAvailable {
			t.Errorf("%s misses a document's files", name)
		}
	}
	if v := read(f.cookie, light, request{EvidenceSnapshot: true})[receipt]; v.File == "" {
		t.Error("the evidence export misses a receipt's file")
	}
	// Asked to, it leaves the receipts out, and only them: they can be too much for one answer.
	apart := read(f.cookie, light, request{EvidenceSnapshot: true, ReceiptsApart: true})
	if v, bill := apart[receipt], apart["original:bill"]; v.File != "" || !v.FileAvailable || bill.PDF == "" || bill.DOCX == "" {
		t.Errorf("with the receipts apart: file %t, %d bytes of it, %d of the bill", v.FileAvailable, len(v.File), len(bill.PDF)+len(bill.DOCX))
	}

	fetch := func(cookie, space, id, format string, headers map[string]string) *httptest.ResponseRecorder {
		t.Helper()
		return send(cookie, "GET", "/api/original?"+url.Values{"event": {space}, "id": {id}, "format": {format}}.Encode(), nil, headers, a.issuedDocument)
	}
	for format, want := range map[string][2]string{"pdf": {"%PDF-the bill", "application/pdf"}, "docx": {"PK-the bill", issuedFormats["docx"]}} {
		for who, cookie := range map[string]string{"an administrator": f.cookie, "a reader": reader} {
			w := fetch(cookie, ledger, "original:bill", format, nil)
			if w.Code != 200 || w.Body.String() != want[0] || w.Header().Get("Content-Type") != want[1] || w.Header().Get("Cache-Control") != "no-store" ||
				!strings.HasPrefix(w.Header().Get("Content-Disposition"), "attachment") || w.Header().Get("Content-Security-Policy") != "default-src 'none'; frame-ancestors 'none'" {
				t.Errorf("the bill as %s for %s: %d %v", format, who, w.Code, w.Header())
			}
		}
	}
	if w := fetch(f.cookie, ledger, "original:donation", "pdf", donor); w.Code != 200 || w.Body.String() != "%PDF-the donation" {
		t.Errorf("the donation's document with reporting data: %d", w.Code)
	}
	for name, w := range map[string]*httptest.ResponseRecorder{
		"403 the donation's document without reporting data": fetch(f.cookie, ledger, "original:donation", "pdf", nil),
		"403 the donation's document for a reader":           fetch(reader, ledger, "original:donation", "docx", nil),
		"403 reporting data for a reader":                    fetch(reader, ledger, "original:donation", "pdf", donor),
		"403 a workspace the reader has no access to":        fetch(reader, fair, "original:bill", "pdf", nil),
		"403 a file that is not there":                       fetch(f.cookie, ledger, "original:half", "docx", nil),
		"404 a document of another workspace":                fetch(f.cookie, fair, "original:bill", "pdf", nil),
		"404 an entry that is no document":                   fetch(f.cookie, ledger, receipt, "pdf", nil),
		"422 another format":                                 fetch(f.cookie, ledger, "original:bill", "PDF", nil),
		"422 no workspace":                                   fetch(f.cookie, "", "original:bill", "pdf", nil),
		"401 nobody signed in":                               fetch("", ledger, "original:bill", "pdf", nil),
	} {
		if code := http.StatusText(w.Code); name[:3] != w.Result().Status[:3] || strings.Contains(w.Body.String(), "%PDF") {
			t.Errorf("%s: %d %s", name, w.Code, code)
		}
	}

	// The same answer, compressed for a browser that takes it so. A refusal and a short answer go as they are.
	plain := send(f.cookie, "POST", "/api/online?event="+ledger, request{}, light, online)
	light["Accept-Encoding"] = "gzip, deflate, br"
	small := send(f.cookie, "POST", "/api/online?event="+ledger, request{}, light, online)
	if small.Header().Get("Content-Encoding") != "gzip" || plain.Header().Get("Content-Encoding") != "" || small.Body.Len() >= plain.Body.Len() {
		t.Fatalf("compressed %d bytes, plain %d: %v", small.Body.Len(), plain.Body.Len(), small.Header())
	}
	unpacked, err := gzip.NewReader(small.Body)
	if err != nil {
		t.Fatal(err)
	}
	if text, err := io.ReadAll(unpacked); err != nil || !json.Valid(text) || len(text) != plain.Body.Len() {
		t.Fatalf("the compressed answer holds %d bytes, the plain one %d: %v", len(text), plain.Body.Len(), err)
	}
	long := strings.Repeat("no ", 1000)
	if told := send(f.cookie, "POST", "/", nil, light, packed(func(w http.ResponseWriter, _ *http.Request) { http.Error(w, long, 409) })); told.Code != 409 || told.Body.String() != long+"\n" {
		t.Fatalf("a long refusal: %d %v", told.Code, told.Header())
	}
	refusal := send(f.cookie, "POST", "/api/online?event="+uuid(), request{}, light, online)
	if refusal.Code != 403 || refusal.Header().Get("Content-Encoding") != "" || !strings.Contains(refusal.Body.String(), "You have no access to this workspace.") {
		t.Fatalf("a refusal: %d %v %q", refusal.Code, refusal.Header(), refusal.Body)
	}
	if short := send(f.cookie, "POST", "/", nil, light, packed(route(func(context.Context, http.ResponseWriter, *http.Request) (any, error) { return "saved", nil }))); short.Body.String() != "\"saved\"\n" || short.Header().Get("Content-Encoding") != "" {
		t.Fatalf("a short answer: %v %q", short.Header(), short.Body)
	}

	// The event's closing reads every file and answers without them.
	receipted(fair)
	call(a.syncEvent, "/api/online?event="+fair, request{Ops: []op{
		{ID: uuid(), Target: uuid(), Kind: "opening", Data: data{Label: "Synthetic opening", Date: day, Amount: amount(8750)}},
		{ID: uuid(), Target: uuid(), Kind: "actual", Data: data{Label: "Synthetic count", Date: day, Amount: amount(0)}},
	}})
	issued(fair, "original:fair", `{"profile":"invoice_a4"}`, "%PDF-the fair's bill", "PK-the fair's bill")
	delete(light, "Accept-Encoding")
	closed := send(f.cookie, "POST", "/api/online?event="+fair, request{Action: "Abschluss"}, light, online)
	var out struct{ Entries []row }
	if err := json.Unmarshal(closed.Body.Bytes(), &out); err != nil || closed.Code != 200 {
		t.Fatalf("closing: %d %s", closed.Code, closed.Body)
	}
	seen := 0
	for _, r := range out.Entries {
		if r.Kind == "original" || r.Kind == "attachment" {
			seen++
			if !r.Data.FileAvailable || r.Data.PDF+r.Data.DOCX+r.Data.File != "" {
				t.Errorf("the closing answers with the files of %s", r.ID)
			}
		}
	}
	if seen != 2 {
		t.Fatalf("the closing names %d documents", seen)
	}
}
