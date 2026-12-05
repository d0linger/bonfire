package main

import (
	"bytes"
	"encoding/json"
	"net/url"
	"testing"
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
	var named, unknown, subject bool
	for _, row := range feed("") {
		switch {
		case row.Action == "Testaktion "+suffix && row.User == label:
			named = true
		case row.Action == "Testaktion "+suffix && row.User == ghostID:
			unknown = true
		case row.Subject == label && row.User == "leitung":
			subject = true
		default:
			t.Fatalf("unexpected audit row: %+v", row)
		}
	}
	if !named || !unknown || !subject {
		t.Fatalf("the feed did not name the account, keep the unknown identity or name the account subject: %v %v %v", named, unknown, subject)
	}
	// The user filter finds the account by its sign-in name, display name,
	// shown name or stored identity.
	for _, who := range []string{cashier, "anna kassa", label, cashierID} {
		rows := feed("&user=" + url.QueryEscape(who))
		if len(rows) != 1 || rows[0].User != label {
			t.Fatalf("the user filter %q found %+v", who, rows)
		}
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
	for _, kept := range [][]byte{[]byte("not json"), []byte(`{"recent":[]}`)} {
		if got := a.nameBackupActors(ctx, kept); !bytes.Equal(got, kept) {
			t.Fatalf("a status without account actors changed: %s", got)
		}
	}
}
