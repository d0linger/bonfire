package main

import (
	"context"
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
	f.value("INSERT INTO grants_event(username,event) VALUES($1,$2) RETURNING username", writer, other.ID)
	admin := f.cookie
	asWriter := func(q request) error {
		f.cookie = cookie
		defer func() { f.cookie = admin }()
		_, err := f.request(t.Context(), a.syncEvent, path, q)
		return err
	}
	const adminOnly = "Only an administrator changes the organization profile."
	var refused problem
	if err := asWriter(request{Ops: []op{renamed}}); !errors.As(err, &refused) || refused.message != adminOnly {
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

	// An original names the profile its question showed: asked with a profile
	// changed since, it is refused, to be checked and confirmed again, and takes
	// no number.
	third := makeOp("sponsorship", data{Label: "Third invoice", Amount: amount(5000), Contact: contact.Target, Fields: map[string]string{"service": "Synthetic service", "due": day}})
	post(third)
	number := post()["nextNumber"].(int64)
	asked := makeOp("original", data{Label: "Third invoice", Reference: third.Target, Number: number, Note: `{"profile":"invoice_transfer_a4","organization":"` + first + `:1"}`})
	asked.Target = "original:" + third.Target
	if _, err := f.request(t.Context(), a.syncEvent, path, request{Ops: []op{asked}}); !errors.As(err, &refused) || refused.code != 409 || refused.message != changedDocumentDetails {
		t.Fatalf("an original was issued with a profile changed since its question: %v", err)
	}
	if got := f.value("SELECT count(*)::text FROM originals WHERE event=$1 AND number=$2", other.ID, number); got != "0" {
		t.Fatalf("the refused original took its number: %s", got)
	}
	asked.Data.Note = `{"profile":"invoice_transfer_a4","organization":"` + other.ID + `:1"}`
	post(asked)
	if got := f.value("SELECT snapshot->>'organization' FROM originals WHERE event=$1 AND number=$2", other.ID, number); got != "Renamed brigade" {
		t.Fatalf("an original asked with the current profile was not issued: %q", got)
	}

	// A conflict over the profile is decided by an administrator only. Adopted,
	// it is the installation's profile from then on, although it was recorded
	// before a newer profile was saved elsewhere.
	device := f.value("SELECT device::text FROM operations WHERE event=$1 AND kind='organization' LIMIT 1", other.ID)
	// The conflict is written straight into the table, as a device's stale
	// change would have left it; its sequence lies far beyond the ones this
	// device reaches in the test, and (device,seq) stays unique.
	stale := uuid()
	adopted := renamed.Data
	adopted.Label = "Adopted brigade"
	if _, err := f.owner.Exec(t.Context(), `INSERT INTO operations(id,event,device,seq,digest,target,base,kind,data,outcome,recorded_at)
		VALUES($1,$2,$3,900,$4,'organization',0,'organization',$5,'Konflikt',now()-interval '1 hour')`,
		stale, other.ID, device, hash(stale), adopted); err != nil {
		t.Fatal(err)
	}
	newer := makeOp("organization", renamed.Data)
	newer.Data.Label, newer.Data.Note, newer.Target, newer.Base = "Third brigade", "Synthetic profile update", "organization", 1
	f.event = first
	f.atomic(a.syncEvent, "/api/online?event="+first, request{Ops: []op{newer}})
	f.event = other.ID
	if label, _ := offered(post()); label != "Third brigade" {
		t.Fatalf("the profile saved last elsewhere is not the installation's: %q", label)
	}
	decide := request{Resolve: stale, Choice: "übernehmen", Reason: "Synthetic profile decision", Last: 1}
	if err := asWriter(decide); !errors.As(err, &refused) || refused.message != adminOnly {
		t.Fatalf("a Write account decided a conflict over the organization profile: %v", err)
	}
	f.atomic(a.syncEvent, path, decide)
	if label, version := offered(post()); label != "Adopted brigade" || version != other.ID+":2" {
		t.Fatalf("an adopted profile is not the installation's: %q %q", label, version)
	}

	// A change elsewhere stamped at the very moment this transaction started
	// cannot be ranked before it either, so it refuses the change as well. It
	// is checked before any change stamped later is written, so the equal
	// moment alone decides.
	tx, err := f.owner.Begin(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = tx.Rollback(context.Background()) })
	tie := uuid()
	if _, err = tx.Exec(t.Context(), `INSERT INTO operations(id,event,device,seq,digest,target,base,kind,data,outcome,recorded_at)
		VALUES($1,$2,$3,903,$4,'organization',2,'organization',$5,'Übernommen',now())`,
		tie, other.ID, device, hash(tie), adopted); err != nil {
		t.Fatal(err)
	}
	if err = profileChangeInTurn(t.Context(), tx, first); !errors.As(err, &refused) || refused.code != 409 || refused.message != overtakenProfileChange {
		t.Fatalf("a profile change stamped at the same moment elsewhere was not refused: %v", err)
	}
	if err = tx.Rollback(t.Context()); err != nil {
		t.Fatal(err)
	}

	// A change whose transaction started before one saved meanwhile in another
	// workspace would rank below it although committed last; it is refused, to
	// be saved again. The change elsewhere is written straight into the table
	// as started later than any request of this test.
	overtaking := uuid()
	if _, err := f.owner.Exec(t.Context(), `INSERT INTO operations(id,event,device,seq,digest,target,base,kind,data,outcome,recorded_at)
		VALUES($1,$2,$3,901,$4,'organization',2,'organization',$5,'Übernommen',now()+interval '1 hour')`,
		overtaking, other.ID, device, hash(overtaking), adopted); err != nil {
		t.Fatal(err)
	}
	late := makeOp("organization", renamed.Data)
	late.Data.Label, late.Data.Note, late.Target, late.Base = "Late brigade", "Synthetic late update", "organization", 2
	f.event = first
	if _, err := f.request(t.Context(), a.syncEvent, "/api/online?event="+first, request{Ops: []op{late}}); !errors.As(err, &refused) || refused.code != 409 || refused.message != overtakenProfileChange {
		t.Fatalf("a profile change overtaken elsewhere was saved: %v", err)
	}
	if got := f.value("SELECT data->>'Label' FROM entries WHERE event=$1 AND kind='organization' ORDER BY revision DESC LIMIT 1", first); got != "Third brigade" {
		t.Fatalf("the refused profile change was stored: %q", got)
	}

	// Adopting a conflict over the profile is such a change too.
	firstDevice := f.value("SELECT device::text FROM operations WHERE event=$1 AND kind='organization' LIMIT 1", first)
	pending := uuid()
	if _, err := f.owner.Exec(t.Context(), `INSERT INTO operations(id,event,device,seq,digest,target,base,kind,data,outcome,recorded_at)
		VALUES($1,$2,$3,902,$4,'organization',0,'organization',$5,'Konflikt',now()-interval '1 hour')`,
		pending, first, firstDevice, hash(pending), late.Data); err != nil {
		t.Fatal(err)
	}
	adopt := request{Resolve: pending, Choice: "übernehmen", Reason: "Synthetic late decision", Last: 2}
	if _, err := f.request(t.Context(), a.syncEvent, "/api/online?event="+first, adopt); !errors.As(err, &refused) || refused.code != 409 || refused.message != overtakenProfileChange {
		t.Fatalf("an adoption overtaken elsewhere was saved: %v", err)
	}
	if got := f.value("SELECT outcome FROM operations WHERE id=$1", pending); got != "Konflikt" {
		t.Fatalf("the refused adoption resolved the conflict: %q", got)
	}

}
