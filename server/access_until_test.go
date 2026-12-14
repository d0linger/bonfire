package main

import (
	"os"
	"testing"
)

// A Read account can end on a date. Only a Read account keeps one, and only a
// date from today on. Once the date has passed, the app's minute loop disables
// the account, ends its sessions and records why.
func TestReadAccessEnds(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	proof := os.Getenv("BONFIRE_ADMIN_PASSWORD")
	workspace := f.value("INSERT INTO events(id,name,starts,ends) VALUES($1,'Access end fixture','2319-03-01','2319-03-01') RETURNING id::text", uuid())
	today := f.value("SELECT (now() AT TIME ZONE 'Europe/Vienna')::date::text")
	yesterday := f.value("SELECT ((now() AT TIME ZONE 'Europe/Vienna')::date-1)::text")

	auditor := "auditor-" + uuid()[:8]
	q := changeAccount{Action: "create", Login: auditor, Label: "Invented examiner", Role: roleRead, Password: secret(), CurrentPassword: proof, Events: []string{workspace}, Reason: "Year-end review access", Until: yesterday}
	if _, err := f.request(t.Context(), a.editAdminUser, "/api/admin/users", q); err != fail("The end of access must be a date from today on.") {
		t.Fatalf("an access end in the past was accepted: %v", err)
	}
	q.Until = today
	f.atomic(a.editAdminUser, "/api/admin/users", q)
	if got := f.value("SELECT access_until::text FROM users WHERE name=$1", auditor); got != today {
		t.Fatalf("access end stored as %q", got)
	}

	// A Write account keeps no end date.
	writer := "writer-" + uuid()[:8]
	f.atomic(a.editAdminUser, "/api/admin/users", changeAccount{Action: "create", Login: writer, Role: roleWrite, Password: secret(), CurrentPassword: proof, Reason: "Synthetic writer", Until: today})
	if got := f.value("SELECT coalesce(access_until::text,'none') FROM users WHERE name=$1", writer); got != "none" {
		t.Fatalf("a Write account kept an access end: %s", got)
	}

	// The date passes: the account and its sessions end, with an audit entry.
	f.value("INSERT INTO sessions(token,username,expires) VALUES($1,$2,now()+interval '1 hour') RETURNING username", hash(secret()), auditor)
	// On its last day the account still works.
	f.value("UPDATE users SET access_until=$2::date WHERE name=$1 RETURNING name", auditor, today)
	if err := a.expireAccess(t.Context()); err != nil {
		t.Fatal(err)
	}
	if got := f.value("SELECT concat_ws(' ',active,(SELECT count(*) FROM sessions WHERE username=u.name)) FROM users u WHERE name=$1", auditor); got != "t 1" {
		t.Fatalf("an account ended on its last day: %s", got)
	}
	f.value("UPDATE users SET access_until=$2::date WHERE name=$1 RETURNING name", auditor, yesterday)
	if err := a.expireAccess(t.Context()); err != nil {
		t.Fatal(err)
	}
	if got := f.value(`SELECT concat_ws(' ',active,(SELECT count(*) FROM sessions WHERE username=u.name),
		(SELECT count(*) FROM audit WHERE action='Zugriffsende erreicht · Konto deaktiviert' AND subject=audit_actor_id(u.name)))
		FROM users u WHERE name=$1`, auditor); got != "f 0 1" {
		t.Fatalf("an account past its access end stayed open: %s", got)
	}
	if got := f.value("SELECT active::text FROM users WHERE name=$1", writer); got != "true" {
		t.Fatalf("an account without an access end was disabled: %s", got)
	}
	// A second run finds nothing more to do.
	if err := a.expireAccess(t.Context()); err != nil {
		t.Fatal(err)
	}
	if got := f.value("SELECT count(*)::text FROM audit WHERE action='Zugriffsende erreicht · Konto deaktiviert'"); got != "1" {
		t.Fatalf("access end recorded %s times", got)
	}
}
