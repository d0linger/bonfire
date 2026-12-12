package main

import (
	"bytes"
	"encoding/json"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// The audit views and the backup job history name the account behind an
// audit identity. An identity without an account and a service actor stay as
// stored, and so does a job history the app cannot read.
func TestAuditActorNames(t *testing.T) {
	f := newTxFixture(t)
	a, ctx := f.app, t.Context()
	suffix := secret()[:8]
	cashier, ghost := "cashier-"+suffix, "ghost-"+suffix
	label := "Anna Kassa (" + cashier + ")"
	f.value("INSERT INTO users(name,display_name,password,role) VALUES($1,'Anna Kassa','synthetic','Write') RETURNING name", cashier)
	f.value("INSERT INTO audit(username,action,subject) VALUES($1,'Testaktion '||$2,'probe') RETURNING id::text", cashier, suffix)
	f.value("INSERT INTO audit(username,action,subject) VALUES($1,'Testaktion '||$2,'probe') RETURNING id::text", ghost, suffix)
	f.value("INSERT INTO audit(username,action,subject) VALUES('leitung','Passwort zurückgesetzt',$1) RETURNING id::text", cashier)
	cashierID := f.value("SELECT audit_actor_id($1)", cashier)
	ghostID := f.value("SELECT audit_actor_id($1)", ghost)

	feed := func(filter string) []auditEntry {
		t.Helper()
		out, err := f.request(ctx, a.adminAudit, "/api/admin/audit?q="+suffix+filter, nil)
		if err != nil {
			t.Fatal(err)
		}
		return out.(map[string]any)["rows"].([]auditEntry)
	}
	var named, unknown, subject, created bool
	for _, row := range feed("") {
		switch {
		case row.Action == "Testaktion "+suffix && row.User == label:
			named = true
		case row.Action == "Testaktion "+suffix && row.User == ghostID:
			unknown = true
		case row.EntityType == "" && row.Subject == label && row.User == "leitung":
			subject = true
		// The change record of the INSERT into users above.
		case row.EntityType == "users" && row.Subject == label:
			created = true
		default:
			t.Fatalf("unexpected audit row: %+v", row)
		}
	}
	if !named || !unknown || !subject || !created {
		t.Fatalf("the feed did not name the account, keep the unknown identity or name the account subjects: %v %v %v %v", named, unknown, subject, created)
	}
	// The user filter finds the account by its sign-in name, display name,
	// shown name or stored identity.
	for _, who := range []string{cashier, "anna kassa", label, cashierID} {
		rows := feed("&user=" + url.QueryEscape(who))
		if len(rows) != 1 || rows[0].User != label {
			t.Fatalf("the user filter %q found %+v", who, rows)
		}
	}
	// The longest shown account, a 160-byte display name with a long e-mail
	// sign-in name, still fits the filter.
	long, longLogin := "long-"+suffix, strings.Repeat("x", 120)+"-"+suffix+"@example.invalid"
	longLabel := strings.Repeat("Ä", 80) + " (" + longLogin + ")"
	f.value("INSERT INTO users(name,login_alias,display_name,password,role) VALUES($1,$2,$3,'synthetic','Write') RETURNING name",
		long, longLogin, strings.Repeat("Ä", 80))
	f.value("INSERT INTO audit(username,action,subject) VALUES($1,'Testaktion '||$2,'probe') RETURNING id::text", long, suffix)
	if rows := feed("&user=" + url.QueryEscape(longLabel)); len(longLabel) <= 256 || len(rows) != 1 || rows[0].User != longLabel {
		t.Fatalf("the user filter with a %d-byte account found %+v", len(longLabel), rows)
	}

	raw := []byte(`{"recent":[{"actor":"` + cashierID + `","days":12345678901234567890},{"actor":"` + ghostID + `"},{"actor":"service/system"}],"active":false}`)
	var status struct {
		Recent []struct {
			Actor string
			Days  json.Number
		}
	}
	if err := json.Unmarshal(a.nameBackupActors(ctx, raw), &status); err != nil {
		t.Fatal(err)
	}
	if len(status.Recent) != 3 || status.Recent[0].Actor != label || status.Recent[0].Days != "12345678901234567890" ||
		status.Recent[1].Actor != ghostID || status.Recent[2].Actor != "service/system" {
		t.Fatalf("the job history was named wrongly: %+v", status)
	}
	for _, kept := range [][]byte{[]byte("not json"), []byte(`{"recent":[]}`),
		[]byte(`{"recent":[{"actor":"` + cashierID + `"}]}garbage`), []byte(`{"recent":[{"actor":"` + cashierID + `"}]} {}`)} {
		if got := a.nameBackupActors(ctx, kept); !bytes.Equal(got, kept) {
			t.Fatalf("a status the proxy cannot name changed: %s", got)
		}
	}

	// Through the proxy: the status is named, and a status beyond the limit
	// passes through as the worker sent it.
	small := []byte(`{"recent":[{"actor":"` + cashierID + `"}]}`)
	large := []byte(`{"recent":[{"actor":"` + cashierID + `"}],"files":["` + strings.Repeat("x", backupStatusLimit) + `"]}`)
	sock := filepath.Join(t.TempDir(), "worker.sock")
	listener, err := net.Listen("unix", sock)
	if err != nil {
		t.Fatal(err)
	}
	worker := &http.Server{ReadHeaderTimeout: time.Second, Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		body := small
		if r.URL.Query().Get("files") == "all" {
			body = large
		}
		_, _ = w.Write(body)
	})}
	go func() { _ = worker.Serve(listener) }()
	t.Cleanup(func() {
		_ = worker.Close()
		backupTransport.CloseIdleConnections()
	})
	t.Setenv("BONFIRE_BACKUP_SOCKET", sock)
	// The transport keys its idle connections by host, not by socket: drop any
	// an earlier test left so the requests below reach this worker.
	backupTransport.CloseIdleConnections()
	proxy := func(query string) []byte {
		t.Helper()
		r := httptest.NewRequestWithContext(ctx, http.MethodGet, "/api/admin/backup"+query, nil)
		r.AddCookie(&http.Cookie{Name: "bonfire_session", Value: f.cookie})
		out := httptest.NewRecorder()
		a.proxyBackup(out, r)
		if out.Code != http.StatusOK {
			t.Fatalf("the backup status %q returned %d: %s", query, out.Code, out.Body.Bytes()[:min(out.Body.Len(), 200)])
		}
		return out.Body.Bytes()
	}
	if err := json.Unmarshal(proxy(""), &status); err != nil || len(status.Recent) != 1 || status.Recent[0].Actor != label {
		t.Fatalf("the proxy did not name the job history: %+v %v", status, err)
	}
	if got := proxy("?files=all"); !bytes.Equal(got, large) {
		t.Fatalf("a status beyond the limit changed in the proxy: %d of %d bytes", len(got), len(large))
	}
}

// A display name is free text. In the CSV export a shown account that
// starts like a formula stays text.
func TestAuditCSVKeepsAccountLabelsText(t *testing.T) {
	out, err := auditCSV([]auditEntry{{User: "=1+1 (cashier)", Subject: " @SUM(A1) (cashier)"}})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(out, ";'=1+1 (cashier);") || !strings.Contains(out, ";' @SUM(A1) (cashier);") {
		t.Fatalf("a shown account reached the CSV as a formula: %s", out)
	}
}

// The journal views name a booking's author as the audit views do: a renamed
// account's earlier sign-in name stays internal, and an author without an
// account keeps the stored name.
func TestJournalActorNames(t *testing.T) {
	f := newTxFixture(t)
	suffix := secret()[:8]
	internal, login := "former-"+suffix, "kassa-"+suffix
	f.value("INSERT INTO users(name,login_alias,display_name,password,role) VALUES($1,$2,'Anna Kassa','synthetic','Read') RETURNING name", internal, login)
	label := func(actor string) string {
		return f.value("SELECT "+journalActorLabel+" FROM (VALUES ($1::text)) AS j(actor)", actor)
	}
	if got, want := label(internal), "Anna Kassa ("+login+")"; got != want {
		t.Fatalf("journal author %q, want %q", got, want)
	}
	if got := label("gone-" + suffix); got != "gone-"+suffix {
		t.Fatalf("an author without an account became %q", got)
	}
}
