package main

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// A booking, its new contact and its receipt go out as one request: all of
// them are stored or, with one refused, none. Interrupted at any statement
// and sent again unchanged, they are stored once.
func TestBookingWithContactAndReceiptIsOneSave(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	year := f.atomic(a.years, "/api/years", fiscalYear{Name: "Synthetic one save", Starts: "2091-01-01", Ends: "2091-12-31"}).(fiscalYear)
	ledger := f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", year.ID)
	f.event = ledger
	// The smallest file the server takes for a JPEG.
	raw := []byte{0xff, 0xd8, 0xff, 0xd9}
	const encoded, date = "/9j/2Q==", "2091-05-01"
	entry := func(name string, digest string) (request, string) {
		contact, booking, document := uuid(), uuid(), uuid()
		return request{ReceiptOnly: true, Ops: []op{
			{ID: uuid(), Target: contact, Kind: "contact", Data: data{Label: name, Date: date}},
			{ID: uuid(), Target: booking, Kind: "expense", Data: data{Label: "Expense of " + name, Date: date, Amount: amount(4820), Contact: contact}},
			{ID: uuid(), Target: document, Kind: "attachment", Data: data{Label: "Expense of " + name, Date: date, Reference: booking, Filename: "till.jpg", Fields: map[string]string{"sha256": digest, "size": "4"}}},
			{ID: uuid(), Target: countKey("file", document, "1"), Kind: "attachment-file", Data: data{Label: "Expense of " + name, Date: date, Reference: document, File: encoded, Fields: map[string]string{"sha256": digest, "size": "4", "revision": "1"}}},
		}}, booking
	}
	stored := func(booking string) string {
		return f.value(`SELECT (SELECT count(*) FROM entries WHERE id=$1)||' '||(SELECT count(*) FROM entries WHERE kind='attachment' AND data->>'Reference'=$1 AND data->>'File'=$2)||' '||
			(SELECT count(*) FROM directory d JOIN entries e ON e.data->>'Contact'=d.id WHERE e.id=$1)`, booking, encoded)
	}
	path := "/api/online?event=" + ledger
	good, booking := entry("Synthetic supplier", digestHex(raw))
	f.atomic(a.syncEvent, path, good)
	if got := stored(booking); got != "1 1 1" {
		t.Fatalf("booking, receipt and contact: %s, want one of each", got)
	}
	// The same request once more, as after a lost answer.
	f.atomic(a.syncEvent, path, good)
	if got := stored(booking); got != "1 1 1" {
		t.Fatalf("sent again: %s, want one of each", got)
	}
	// A receipt that is not the file it names takes the booking and the contact back.
	bad, refused := entry("Synthetic refusal", digestHex([]byte("another file")))
	before := f.snapshot()
	if _, err := f.request(t.Context(), a.syncEvent, path, bad); err == nil {
		t.Fatal("a receipt with a wrong checksum was accepted")
	}
	if got := stored(refused); got != "0 0 0" {
		t.Fatalf("a refused receipt left something behind: %s", got)
	}
	for table, was := range before {
		if table != "sessions" && f.snapshot()[table] != was {
			t.Fatalf("a refused receipt changed %s", table)
		}
	}
}

// Tabs share one session. A page opened in one account's sign-in neither saves,
// looks up nor reads anything once another account signed in beside it.
func TestPageOfAnotherSignInIsRefused(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	year := f.atomic(a.years, "/api/years", fiscalYear{Name: "Synthetic two tabs", Starts: "2092-01-01", Ends: "2092-12-31"}).(fiscalYear)
	f.event = f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", year.ID)
	mux := http.NewServeMux()
	mux.HandleFunc("POST /api/online", route(a.syncEvent))
	mux.HandleFunc("POST /api/news", route(a.news))
	send := func(page, path, body string) int {
		r := httptest.NewRequestWithContext(t.Context(), http.MethodPost, path, strings.NewReader(body))
		r.AddCookie(&http.Cookie{Name: "bonfire_session", Value: f.cookie})
		if page != "" {
			r.Header.Set("X-Bonfire-Account", page)
		}
		w := httptest.NewRecorder()
		a.ownSignIn(mux).ServeHTTP(w, r)
		return w.Code
	}
	online := "/api/online?event=" + f.event
	save := `{"ReceiptOnly":true,"Ops":[{"ID":"` + uuid() + `","Target":"` + uuid() + `","Kind":"expense","Data":{"Label":"Synthetic","Date":"2092-05-01","Amount":100}}]}`
	stored := func() string {
		return f.value("SELECT (SELECT count(*) FROM operations)||' '||(SELECT count(*) FROM news_seen WHERE edition=77)")
	}
	before := stored()
	for name, request := range map[string][2]string{
		"save": {online, save}, "lookup": {online, `{"CheckOperation":"` + uuid() + `"}`}, "reading": {online, "{}"}, "news": {"/api/news", `{"Seen":77}`},
	} {
		// The second is the account's name in another spelling, which is another one.
		for _, page := range []string{"other", "Leitung", "leit%C3%BCng"} {
			if code := send(page, request[0], request[1]); code != http.StatusUnauthorized {
				t.Errorf("%s of a page of %s: %d, want 401", name, page, code)
			}
		}
	}
	if now := stored(); now != before {
		t.Fatalf("operations and news: %s, want %s", now, before)
	}
	// Its own page, percent-encoded or not, and a client that names none go on.
	for _, page := range []string{"leitung", "%6Ceitung", ""} {
		if code := send(page, online, save); code != http.StatusOK {
			t.Errorf("a save of a page of %q: %d, want 200", page, code)
		}
	}
}

// Looking a lost entry up and printing slips wait for the installation lock
// before they take the workspace. Taken the other way round, an account given
// access to the workspace at that moment ended one of the two as a deadlock.
func TestWorkspaceIsLockedAfterTheInstallation(t *testing.T) {
	f := newTxFixture(t)
	a, ctx := f.app, t.Context()
	year := f.atomic(a.years, "/api/years", fiscalYear{Name: "Synthetic lock order", Starts: "2090-01-01", Ends: "2090-12-31"}).(fiscalYear)
	f.event = f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", year.ID)
	holder, err := f.owner.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer holder.Rollback(context.Background())
	if _, err = holder.Exec(ctx, "SELECT pg_advisory_xact_lock(751025)"); err != nil {
		t.Fatal(err)
	}
	done := make(chan error, 1)
	go func() {
		_, err := f.request(ctx, a.syncEvent, "/api/online?event="+f.event, request{CheckOperation: uuid()})
		done <- err
	}()
	for i := 0; f.value("SELECT count(*)::text FROM pg_locks WHERE locktype='advisory' AND NOT granted") == "0"; i++ {
		if i > 200 {
			t.Fatal("the lookup never waited for the installation lock")
		}
		time.Sleep(25 * time.Millisecond)
	}
	// The workspace is still free for the one that holds the installation lock.
	if _, err = holder.Exec(ctx, "SELECT 1 FROM events WHERE id=$1 FOR UPDATE NOWAIT", f.event); err != nil {
		t.Fatalf("the waiting lookup holds the workspace: %v", err)
	}
	if err = holder.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	if err = <-done; err != nil {
		t.Fatal(err)
	}
}
