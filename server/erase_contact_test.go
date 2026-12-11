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
	if _, err := f.owner.Exec(t.Context(), "SELECT erase_contact('no-such-contact')"); err == nil {
		t.Fatal("an unknown contact was erased")
	}
}
