package main

import (
	"errors"
)

// The organization profile is the installation's: the profile recorded last, in
// any workspace, names the sender in every other one, in the workplace header
// and in originals issued there. Only an administrator changes it, and an
// original already issued keeps the profile it was made with.
func (f *transactionFixture) checkInstallationProfile(year, day string) {
	a, t := f.app, f.t
	first := f.event
	issued := f.value("SELECT encode(sha256(pdf),'hex') || encode(sha256(docx),'hex') || md5(snapshot::text) FROM originals WHERE event=$1", first)
	other := f.atomic(a.events, "/api/events", event{Name: "Profile elsewhere", Starts: day, Ends: day, Year: year}).(event)
	f.event = other.ID
	path := "/api/online?event=" + other.ID
	post := func(ops ...op) map[string]any { return f.atomic(a.syncEvent, path, request{Ops: ops}).(map[string]any) }
	offered := func(out map[string]any) (string, string) {
		p, _ := out["organization"].(data)
		version, _ := out["organizationVersion"].(string)
		return p.Label, version
	}
	if label, version := offered(post()); label != "Sample brigade" || version != first+":1" {
		t.Fatalf("a workspace without a profile did not receive the installation's: %q %q", label, version)
	}
	makeOp := func(kind string, d data) op { d.Date = day; return op{ID: uuid(), Target: uuid(), Kind: kind, Data: d} }
	renamed := makeOp("organization", data{Label: "Renamed brigade", Address: "Fixture Street 3\n1000 Exampletown", Fields: map[string]string{"IBAN": "AT000000000000000000", "holder": "Renamed brigade", "legal": "Test statement"}})
	renamed.Target = "organization"

	// A Write account keeps the books but does not change the sender of every workspace.
	writer, cookie := "profile-writer-"+secret()[:8], secret()
	f.value("INSERT INTO users(name,password,role) VALUES($1,'synthetic','Write') RETURNING name", writer)
	f.value("INSERT INTO sessions(token,username,expires) VALUES($1,$2,now()+interval '1 hour') RETURNING username", hash(cookie), writer)
	admin := f.cookie
	f.cookie = cookie
	_, err := f.request(t.Context(), a.syncEvent, path, request{Ops: []op{renamed}})
	f.cookie = admin
	var refused problem
	if !errors.As(err, &refused) || refused.code != 403 {
		t.Fatalf("a Write account changed the organization profile: %v", err)
	}

	if label, version := offered(post(renamed)); label != "Renamed brigade" || version != other.ID+":1" {
		t.Fatalf("the profile saved last is not the installation's: %q %q", label, version)
	}
	f.event = first
	back := f.atomic(a.syncEvent, "/api/online?event="+first, request{}).(map[string]any)
	if label, _ := offered(back); label != "Renamed brigade" {
		t.Fatalf("the workspace with an older profile kept showing it: %q", label)
	}
	header := f.atomic(a.workplace, "/api/workplace?event="+first, nil).(map[string]any)
	if p, _ := header["organization"].(map[string]any); p["Label"] != "Renamed brigade" {
		t.Fatalf("the workplace header names another sender: %v", header["organization"])
	}
	if got := f.value("SELECT encode(sha256(pdf),'hex') || encode(sha256(docx),'hex') || md5(snapshot::text) FROM originals WHERE event=$1", first); got != issued {
		t.Fatal("an issued original changed with the organization profile")
	}

	// An original issued in the other workspace now names the renamed sender.
	f.event = other.ID
	next := post()["nextNumber"].(int64)
	contact := makeOp("contact", data{Label: "Second sponsor", Address: "Fixture Street 4\n1000 Exampletown"})
	sponsor := makeOp("sponsorship", data{Label: "Second invoice", Amount: amount(5000), Contact: contact.Target, Fields: map[string]string{"service": "Synthetic service", "due": day}})
	post(contact, sponsor)
	original := makeOp("original", data{Label: "Second invoice", Reference: sponsor.Target, Number: next, Note: `{"profile":"invoice_transfer_a4"}`})
	original.Target = "original:" + sponsor.Target
	post(original)
	if got := f.value("SELECT snapshot->>'organization' FROM originals WHERE event=$1 AND number=$2", other.ID, next); got != "Renamed brigade" {
		t.Fatalf("an original named another sender than the installation's profile: %q", got)
	}
}
