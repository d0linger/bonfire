package main

import "testing"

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
		Data: data{Label: name + " II", Date: day, Address: "Synthetic Lane 2\n1234 Nowhere", Fields: fields}}}})

	// Another contact with a revision of its own stays as it is.
	kept := uuid()
	call(a.syncEvent, "/api/online?event="+ledger, request{Ops: []op{{ID: uuid(), Target: kept, Kind: "contact",
		Data: data{Label: "Synthetic Kept " + kept[:8], Date: day, Address: "Kept Lane 1", Fields: map[string]string{"birth": "1902-03-04"}}}}})
	call(a.syncEvent, "/api/online?event="+ledger, request{Ops: []op{{ID: uuid(), Target: kept, Base: 1, Kind: "contact",
		Data: data{Label: "Synthetic Kept " + kept[:8], Date: day, Address: "Kept Lane 2", Fields: map[string]string{"birth": "1902-03-04"}}}}})
	keptRows := func() string {
		return f.value(`SELECT md5((SELECT revision||data::text FROM directory WHERE id=$1)
			||(SELECT string_agg(data::text,',' ORDER BY recorded_at,id) FROM operations WHERE target=$1))`, kept)
	}
	before := keptRows()

	// A booking within the retention period keeps the contact.
	booking := uuid()
	call(a.syncEvent, "/api/online?event="+ledger, request{Ops: []op{{ID: uuid(), Target: booking, Kind: "income",
		Data: data{Label: "Synthetic income", Date: day, Amount: amount(1000), Method: "Bar", Contact: contact}}}})
	if _, err := f.owner.Exec(t.Context(), "SELECT erase_contact($1)", contact); err == nil {
		t.Fatal("a contact named by a booking of the retention period was erased")
	}
	if _, err := f.owner.Exec(t.Context(), "UPDATE entries SET data=jsonb_set(data,'{Date}','\"2001-01-01\"') WHERE id=$1", booking); err != nil {
		t.Fatal(err)
	}

	if f.value("SELECT has_function_privilege('bonfire_runtime','public.erase_contact(text)','EXECUTE')::text") != "false" {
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
	if f.value("SELECT count(*)::text FROM audit WHERE action='Kontakt nach Ablauf der Aufbewahrung gelöscht' AND subject=$1", contact) != "1" {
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
	// A form still open with the old details only adds a conflict, which a
	// second erasure clears as well.
	call(a.syncEvent, "/api/online?event="+ledger, request{Ops: []op{{ID: uuid(), Target: contact, Base: 2, Kind: "contact",
		Data: data{Label: name + " III", Date: day, Address: "Synthetic Lane 3\n1234 Nowhere", Fields: fields}}}})
	if got := f.value("SELECT data->>'Label' FROM directory WHERE id=$1", contact); got != "Gelöscht · "+contact[:8] {
		t.Fatalf("a stale form restored the contact as %q", got)
	}
	f.value("SELECT erase_contact($1)::text", contact)
	if found := f.value("SELECT count(*)::text FROM operations WHERE strpos(data::text,'Synthetic Lane')>0"); found != "0" {
		t.Fatalf("%s operations still hold the old address after the second erasure", found)
	}
	if _, err := f.owner.Exec(t.Context(), "SELECT erase_contact('no-such-contact')"); err == nil {
		t.Fatal("an unknown contact was erased")
	}
}
