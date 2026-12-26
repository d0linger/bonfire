package main

import (
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"
)

// A contact erased after its retention period keeps its identity, but no row
// holds its name, address or birth date any more, in any revision. Only the
// database owner can erase, and the audit chains stay intact.
func TestEraseContactAfterRetention(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	call := func(fn endpoint, path string, body any) any {
		t.Helper()
		v, err := f.request(t.Context(), fn, path, body)
		if err != nil {
			t.Fatal(path, err)
		}
		return v
	}
	const day = "2401-03-10"
	y := call(a.years, "/api/years", fiscalYear{Name: "Erasure year", Starts: "2401-03-01", Ends: "2401-03-31"}).(fiscalYear)
	ledger := f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", y.ID)
	contact, name := uuid(), "Synthetic Erasable "+uuid()[:8]
	fields := map[string]string{"given": "Synthetic", "family": "Erasable", "birth": "1901-02-03"}
	call(a.syncEvent, "/api/online?event="+ledger, request{Ops: []op{{ID: uuid(), Target: contact, Kind: "contact",
		Data: data{Label: name, Date: day, Address: "Synthetic Lane 1\n1234 Nowhere", Fields: fields}}}})
	call(a.syncEvent, "/api/online?event="+ledger, request{Ops: []op{{ID: uuid(), Target: contact, Base: 1, Kind: "contact",
		Data: data{Label: name + " II", Date: day, Note: "Synthetic move", Address: "Synthetic Lane 2\n1234 Nowhere", Fields: fields}}}})

	// Another contact with a revision of its own stays as it is.
	kept := uuid()
	call(a.syncEvent, "/api/online?event="+ledger, request{Ops: []op{{ID: uuid(), Target: kept, Kind: "contact",
		Data: data{Label: "Synthetic Kept " + kept[:8], Date: day, Address: "Kept Lane 1", Fields: map[string]string{"birth": "1902-03-04"}}}}})
	call(a.syncEvent, "/api/online?event="+ledger, request{Ops: []op{{ID: uuid(), Target: kept, Base: 1, Kind: "contact",
		Data: data{Label: "Synthetic Kept " + kept[:8], Date: day, Note: "Synthetic move", Address: "Kept Lane 2", Fields: map[string]string{"birth": "1902-03-04"}}}}})
	keptRows := func() string {
		return f.value(`SELECT md5((SELECT revision||data::text FROM directory WHERE id=$1)
			||(SELECT string_agg(data::text,',' ORDER BY recorded_at,id) FROM operations WHERE target=$1))`, kept)
	}
	before := keptRows()

	// A booking within the retention period keeps its contact, and so does its
	// kept version once the booking names another one or is removed.
	held, booking := uuid(), uuid()
	call(a.syncEvent, "/api/online?event="+ledger, request{Ops: []op{{ID: uuid(), Target: held, Kind: "contact",
		Data: data{Label: "Synthetic Held " + held[:8], Date: day}}}})
	call(a.syncEvent, "/api/online?event="+ledger, request{Ops: []op{{ID: uuid(), Target: booking, Kind: "income",
		Data: data{Label: "Synthetic income", Date: day, Amount: amount(1000), Method: "Bar", Contact: held}}}})
	if _, err := f.owner.Exec(t.Context(), "SELECT erase_contact($1)", held); err == nil {
		t.Fatal("a contact named by a booking of the retention period was erased")
	}
	call(a.syncEvent, "/api/online?event="+ledger, request{Ops: []op{{ID: uuid(), Target: booking, Base: 1, Kind: "income",
		Data: data{Label: "Synthetic income", Date: day, Note: "Synthetic correction", Amount: amount(1000), Method: "Bar", Contact: kept}}}})
	if f.value("SELECT data->>'Contact' FROM entries WHERE id=$1", booking) != kept {
		t.Fatal("the booking still names its first contact")
	}
	if _, err := f.owner.Exec(t.Context(), "SELECT erase_contact($1)", held); err == nil {
		t.Fatal("a contact named by the earlier version of a booking of the retention period was erased")
	}
	call(a.changeEventEntry, "/api/events/entries", map[string]any{"Action": "remove", "Event": ledger, "Target": booking, "Request": uuid(), "Revision": 2, "Reason": "Entered by mistake"})
	if _, err := f.owner.Exec(t.Context(), "SELECT erase_contact($1)", held); err == nil {
		t.Fatal("a contact named by a removed booking of the retention period was erased")
	}
	// A booking whose retention period has ended does not keep it.
	old := call(a.years, "/api/years", fiscalYear{Name: "Expired year", Starts: "1951-03-01", Ends: "1951-03-31"}).(fiscalYear)
	oldLedger := f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", old.ID)
	call(a.syncEvent, "/api/online?event="+oldLedger, request{Ops: []op{{ID: uuid(), Target: uuid(), Kind: "income",
		Data: data{Label: "Synthetic old income", Date: "1951-03-10", Amount: amount(1000), Method: "Bar", Contact: contact}}}})

	if f.value("SELECT has_function_privilege('bonfire_runtime','public.erase_contact(text,boolean)','EXECUTE')::text") != "false" {
		t.Fatal("the application can erase contacts")
	}
	if got := f.value("SELECT erase_contact($1)::text", contact); got != "3" {
		t.Fatalf("erasure changed %s rows, want the current row and its two revisions", got)
	}
	for _, needle := range []string{"Synthetic Erasable", "Synthetic Lane", "1901-02-03"} {
		if found := f.value(`SELECT (SELECT count(*) FROM directory WHERE strpos(data::text,$1)>0)
			+(SELECT count(*) FROM operations WHERE strpos(data::text,$1)>0)
			+(SELECT count(*) FROM entries WHERE strpos(data::text,$1)>0)
			+(SELECT count(*) FROM journal_history WHERE strpos(data::text,$1)>0)
			+(SELECT count(*) FROM audit WHERE strpos(concat_ws(' ',action,subject,changes::text),$1)>0)`, needle); found != "0" {
			t.Errorf("%s rows still hold %q", found, needle)
		}
	}
	if got := f.value("SELECT (data->>'Retired')||' '||(data->>'Label') FROM directory WHERE id=$1", contact); got != "true Gelöscht · "+contact[:8] {
		t.Fatalf("the erased contact reads %q", got)
	}
	if f.value("SELECT count(*)::text FROM audit WHERE action='Kontakt nach Ablauf der Aufbewahrung gelöscht' AND subject=$1 AND username='service/operator'", contact) != "1" {
		t.Fatal("the erasure is not in the audit log")
	}
	for _, chain := range call(a.adminIntegrity, "/api/admin/audit/integrity", nil).(map[string]any)["chains"].([]auditChainCheck) {
		if !chain.OK {
			t.Fatalf("broken audit chain on %s after an erasure", chain.Lane)
		}
	}
	if keptRows() != before {
		t.Fatal("the erasure changed another contact")
	}
	// A form still open with the old details is refused and stores nothing.
	if _, err := f.request(t.Context(), a.syncEvent, "/api/online?event="+ledger, request{Ops: []op{{ID: uuid(), Target: contact, Base: 2, Kind: "contact",
		Data: data{Label: name + " III", Date: day, Note: "Synthetic stale form", Address: "Synthetic Lane 3\n1234 Nowhere", Fields: fields}}}}); err == nil {
		t.Fatal("a stale form was accepted for an erased contact")
	}
	if found := f.value("SELECT count(*)::text FROM operations WHERE strpos(data::text,'Synthetic Lane')>0"); found != "0" {
		t.Fatalf("%s operations hold the old address after a stale form", found)
	}
	if _, err := f.owner.Exec(t.Context(), "SELECT erase_contact('no-such-contact')"); err == nil {
		t.Fatal("an unknown contact was erased")
	}
}

// A person entered three times and merged is one contact: erasing any of the
// three, the one kept or a duplicate, erases all, and a booking still within its
// retention period under any of the names keeps them all. A duplicate restored
// from its merge is a contact of its own again, whatever it is archived for later.
func TestEraseContactTakesItsDuplicates(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	call := func(fn endpoint, path string, body any) any {
		t.Helper()
		v, err := f.request(t.Context(), fn, path, body)
		if err != nil {
			t.Fatal(path, err)
		}
		return v
	}
	const day = "2411-03-10"
	y := call(a.years, "/api/years", fiscalYear{Name: "Merged erasure year", Starts: "2411-03-01", Ends: "2411-03-31"}).(fiscalYear)
	ledger := f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", y.ID)
	try := func(o op) error {
		o.ID, o.Data.Date = uuid(), day
		_, err := f.request(t.Context(), a.syncEvent, "/api/online?event="+ledger, request{Ops: []op{o}})
		return err
	}
	save := func(o op) {
		t.Helper()
		if err := try(o); err != nil {
			t.Fatal(err)
		}
	}
	births := map[string]string{"Anna": "1903-01-01", "Annamaria": "1903-02-02", "Ann": "1903-03-03", "Restored": "1903-04-04", "Rearchived": "1903-05-05", "Again": "1903-06-06"}
	details := func(name string) data {
		return data{Label: "Synthetic " + name, Address: "Lane of " + name, Fields: map[string]string{"given": name, "family": "Duplicate", "birth": births[name]}}
	}
	contacts := map[string]string{}
	add := func(names ...string) {
		t.Helper()
		for _, name := range names {
			contacts[name] = uuid()
			save(op{Target: contacts[name], Kind: "contact", Data: details(name)})
		}
	}
	merge := func(from, to string, seen ...seenUse) {
		t.Helper()
		call(a.mergeContact, "/api/contacts/merge", map[string]any{"From": contacts[from], "To": contacts[to], "Reason": "Entered twice", "Seen": seen})
	}
	state := func(name string, retired bool, action, reason string) op {
		t.Helper()
		d := details(name)
		d.Retired, d.Fields["lifecycle"], d.Fields["lifecycleReason"] = retired, action, reason
		revision, err := strconv.ParseInt(f.value("SELECT revision::text FROM directory WHERE id=$1", contacts[name]), 10, 64)
		if err != nil {
			t.Fatal(err)
		}
		return op{Target: contacts[name], Base: revision, Kind: "contact", Data: d}
	}
	holders := func(name string) string {
		return f.value(`SELECT ((SELECT count(*) FROM directory WHERE data::text ~ $1)
			+(SELECT count(*) FROM operations WHERE data::text ~ $1)
			+(SELECT count(*) FROM entries WHERE data::text ~ $1)
			+(SELECT count(*) FROM journal_history WHERE data::text ~ $1)
			+(SELECT count(*) FROM audit WHERE concat_ws(' ',action,subject,changes::text) ~ $1))::text`, name)
	}

	add("Anna", "Annamaria", "Ann", "Restored", "Rearchived")
	merge("Ann", "Annamaria") // a duplicate of a duplicate
	merge("Annamaria", "Anna")
	for _, name := range []string{"Restored", "Rearchived"} {
		merge(name, "Anna")
		save(state(name, false, "Wiederhergestellt", "Another person"))
	}
	save(state("Rearchived", true, "Archiviert", "Zusammengeführt mit another file of ours"))
	// One merged again after its restore is a duplicate, also when that merge
	// began first and waited for the restore: the times of the two mislead.
	add("Again")
	merge("Again", "Anna")
	save(state("Again", false, "Wiederhergestellt", "Parted by mistake"))
	merge("Again", "Anna")
	if _, err := f.owner.Exec(t.Context(), "UPDATE operations SET recorded_at=recorded_at+interval '1 hour' WHERE target=$1 AND base>0", contacts["Again"]); err != nil {
		t.Fatal(err)
	}
	// Any save ends the link, so an archived duplicate must take none but a restore.
	if try(state("Ann", true, "Archiviert", "Another address")) == nil {
		t.Fatal("an archived duplicate took a change")
	}
	links := func() string {
		return f.value("SELECT string_agg(data->'Fields'->>'given',',' ORDER BY data->'Fields'->>'given') FROM directory WHERE data->'Fields'->>'mergedInto'=$1", contacts["Anna"])
	}
	if got := links(); got != "Again,Annamaria" {
		t.Fatalf("after three restores and a second merge, linked as duplicates: %s", got)
	}
	// A restore before schema 67 kept the link: the migration ends it.
	source, err := migrations.ReadFile("067.sql")
	if err != nil {
		t.Fatal(err)
	}
	_, step, _ := strings.Cut(string(source), "DO $$")
	step, _, found := strings.Cut(step, "\n$$;")
	if !found {
		t.Fatal("the migration has no step for links kept before")
	}
	if _, err = f.owner.Exec(t.Context(), "UPDATE directory SET data=jsonb_set(data,'{Fields,mergedInto}',to_jsonb($1::text)) WHERE id=ANY($2)", contacts["Anna"], []string{contacts["Restored"], contacts["Rearchived"]}); err != nil {
		t.Fatal(err)
	}
	if got := links(); got != "Again,Annamaria,Rearchived,Restored" {
		t.Fatalf("before the migration's step, linked: %s", got)
	}
	if _, err = f.owner.Exec(t.Context(), "DO $$"+step+"\n$$"); err != nil {
		t.Fatal(err)
	}
	if got := links(); got != "Again,Annamaria" {
		t.Fatalf("after the migration's step, linked: %s", got)
	}
	listed := "SELECT string_agg(data->'Fields'->>'given',',' ORDER BY data->'Fields'->>'given') FROM directory WHERE id IN (SELECT contact_with_duplicates($1))"
	for _, name := range []string{"Anna", "Annamaria", "Ann", "Again"} {
		if got := f.value(listed, contacts[name]); got != "Again,Ann,Anna,Annamaria" {
			t.Fatalf("for %s the operator is told of %s", name, got)
		}
	}
	if f.value("SELECT (has_function_privilege('bonfire_runtime','public.erase_contact(text,boolean)','EXECUTE') OR has_function_privilege('bonfire_runtime','public.contact_with_duplicates(text)','EXECUTE'))::text") != "false" {
		t.Fatal("the application can call what the operator erases with")
	}
	others := []string{holders("Restored"), holders("Rearchived")}
	if got := f.value("SELECT erase_contact($1)::text", contacts["Ann"]); got != "9" {
		t.Fatalf("erasure changed %s rows, want four current rows, a revision of each and one more of the contact merged twice", got)
	}
	for _, held := range []string{"Ann", births["Anna"], births["Annamaria"], births["Ann"], births["Again"]} {
		if got := holders(held); got != "0" {
			t.Errorf("%s rows still hold %q", got, held)
		}
	}
	for _, name := range []string{"Anna", "Annamaria", "Ann", "Again"} {
		if f.value("SELECT count(*)::text FROM audit WHERE action='Kontakt nach Ablauf der Aufbewahrung gelöscht' AND subject=$1", contacts[name]) != "1" {
			t.Errorf("the erasure of %s is not in the audit log", name)
		}
	}
	if now := []string{holders("Restored"), holders("Rearchived")}; !slices.Equal(now, others) || now[0] == "0" || now[1] == "0" {
		t.Fatalf("contacts of their own were erased too: %v, before %v", now, others)
	}

	// Repeated after a restore, an erasure takes the one contact recorded: the
	// duplicate that backup still knows was a contact of its own by then. It
	// stays, but names the one erased no longer.
	add("Backed", "Apart")
	merge("Apart", "Backed")
	apart := holders("Apart")
	if got := f.value("SELECT erase_contact($1,only_this=>true)::text", contacts["Backed"]); got != "3" || holders("Backed") != "0" {
		t.Fatalf("a repeated erasure changed %s rows and left %s", got, holders("Backed"))
	}
	if now := holders("Apart"); now != apart || now == "0" {
		t.Fatalf("a repeated erasure took a duplicate that was not recorded: %s, before %s", now, apart)
	}

	// The booking names the duplicate and can no longer be moved.
	add("Kept", "Held")
	booking := uuid()
	save(op{Target: booking, Kind: "income", Data: data{Label: "Synthetic income", Amount: amount(1000), Method: "Bar", Contact: contacts["Held"]}})
	merge("Held", "Kept", seenUse{Event: ledger, ID: booking, Revision: 1})
	before := []string{holders("Kept"), holders("Held")}
	if _, err := f.owner.Exec(t.Context(), "SELECT erase_contact($1)", contacts["Kept"]); err == nil || !strings.Contains(err.Error(), contacts["Held"]) {
		t.Fatalf("a duplicate named by a booking of the retention period: %v", err)
	}
	// Repeated after a restore, all contacts recorded for one erasure go into
	// one statement: refused for one of them, it changes none either.
	const repeat = "SELECT erase_contact(id, only_this => true) FROM unnest($1::text[]) AS id"
	if _, err := f.owner.Exec(t.Context(), repeat, []string{contacts["Kept"], contacts["Held"]}); err == nil || !strings.Contains(err.Error(), contacts["Held"]) {
		t.Fatalf("a repeated erasure of a contact named by a booking: %v", err)
	}
	if now := []string{holders("Kept"), holders("Held")}; !slices.Equal(now, before) {
		t.Fatalf("the refused erasures changed something: %v, before %v", now, before)
	}
	add("Both", "Twofold")
	merge("Twofold", "Both")
	if _, err := f.owner.Exec(t.Context(), repeat, []string{contacts["Both"], contacts["Twofold"]}); err != nil || holders("Both") != "0" || holders("Twofold") != "0" {
		t.Fatalf("a repeated erasure left %s and %s: %v", holders("Both"), holders("Twofold"), err)
	}
	for _, chain := range call(a.adminIntegrity, "/api/admin/audit/integrity", nil).(map[string]any)["chains"].([]auditChainCheck) {
		if !chain.OK {
			t.Fatalf("broken audit chain on %s after an erasure", chain.Lane)
		}
	}

	// A merge or a booking that is just being saved is waited for: the
	// duplicate it adds is erased too, the booking it adds keeps the contact.
	add("Late", "Later", "Busy")
	during := func(change string, args ...any) error {
		t.Helper()
		tx, err := f.owner.Begin(t.Context())
		if err != nil {
			t.Fatal(err)
		}
		defer tx.Rollback(t.Context())
		if _, err = tx.Exec(t.Context(), change, args...); err != nil {
			t.Fatal(err)
		}
		done := make(chan error, 1)
		go func() {
			_, err := f.owner.Exec(t.Context(), "SELECT erase_contact($1)", args[0])
			done <- err
		}()
		for f.value("SELECT count(*)::text FROM pg_locks WHERE NOT granted AND relation='directory'::regclass") == "0" {
			select {
			case err := <-done:
				t.Fatalf("the erasure did not wait: %v", err)
			case <-time.After(20 * time.Millisecond):
			}
		}
		if err = tx.Commit(t.Context()); err != nil {
			t.Fatal(err)
		}
		return <-done
	}
	if err := during(`UPDATE directory SET data=jsonb_set(jsonb_set(data,'{Retired}','true'),'{Fields}',data->'Fields'||jsonb_build_object('mergedInto',$1::text,'lifecycle','Archiviert','lifecycleReason','Zusammengeführt mit Synthetic Late: Entered twice')) WHERE id=$2`, contacts["Late"], contacts["Later"]); err != nil {
		t.Fatal(err)
	}
	for _, held := range []string{"Late", "Later"} {
		if got := holders(held); got != "0" {
			t.Errorf("%s rows still hold %q, merged while the erasure waited", got, held)
		}
	}
	if err := during(`WITH named AS (SELECT id FROM directory WHERE id=$1 FOR SHARE)
		UPDATE entries SET data=jsonb_set(data,'{Contact}',to_jsonb((SELECT id FROM named))) WHERE id=$2`, contacts["Busy"], booking); err == nil || !strings.Contains(err.Error(), contacts["Busy"]) {
		t.Fatalf("a booking saved while the erasure waited: %v", err)
	}
}

// A contact of a name already taken needs a detail that tells the two apart.
// Any will do, as the browser asks for no certain length.
func TestContactOfTheSameName(t *testing.T) {
	f := newTxFixture(t)
	_, _, ledger, _ := f.carryLedgers("2765", "2766")
	for _, c := range []struct {
		detail string
		taken  bool
	}{{"", false}, {" ", true}, {"ää", false}, {"2", false}} {
		contact := op{ID: uuid(), Target: uuid(), Kind: "contact", Data: data{Label: "Synthetic namesake", Date: "2765-01-01", Fields: map[string]string{"distinct": c.detail}}}
		if err := f.book(ledger, contact); (err != nil) != c.taken {
			t.Fatalf("a contact told apart by %q: %v", c.detail, err)
		}
	}
}
