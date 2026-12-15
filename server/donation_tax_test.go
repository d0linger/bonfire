package main

import (
	"encoding/json"
	"encoding/xml"
	"regexp"
	"strings"
	"testing"
)

// An invented identifier of the length and alphabet the tax office uses.
// inventedKey: 128 bytes in base64, as a real identifier has.
func inventedKey(c byte) string { return strings.Repeat(string(c), 171) + "=" }

func TestTaxRecordsCompareWithWhatWasSent(t *testing.T) {
	keys := map[string]string{"2025-00001": inventedKey('A'), "2025-00002": inventedKey('B'), "2025-00004": inventedKey('D')}
	totals := map[string]int64{"2025-00001": 5000, "2025-00002": 12345, "2025-00004": 100}
	sent := map[string]int64{"2025-00001": 5000, "2025-00002": 10000, "2025-00003": 700}
	got := taxRecords(totals, sent, keys)
	want := []taxRecord{
		{"A", "2025-00002", "123.45", ""},
		{"S", "2025-00003", "", ""},
		{"E", "2025-00004", "1.00", inventedKey('D')},
	}
	if len(got) != len(want) {
		t.Fatalf("records %+v, want %+v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("record %d is %+v, want %+v", i, got[i], want[i])
		}
	}
	if len(taxRecords(map[string]int64{"2025-00001": 5000}, map[string]int64{"2025-00001": 5000}, keys)) != 0 {
		t.Fatal("an unchanged total is sent again")
	}
}

// The file follows the schema's order and patterns (UebermittlungSonderausgaben_2).
func TestTaxFileFollowsTheSchema(t *testing.T) {
	file := taxFile{Info: &taxInfo{"123456789", "123456789"},
		Spec: taxSpec{"0123456789abcdef0123456789abcdef", "2026-02-01T10:00:00", "FF", "2025"},
		Records: taxRecords(map[string]int64{"2025-00001": 99999999, "2025-00002": 1, "2025-00004": 5000}, map[string]int64{"2025-00003": 1, "2025-00004": 4000},
			map[string]string{"2025-00001": inventedKey('x'), "2025-00002": inventedKey('/')})}
	body, err := xml.MarshalIndent(file, "", " ")
	if err != nil {
		t.Fatal(err)
	}
	text := string(body)
	order := []string{`<SonderausgabenUebermittlung xmlns="https://finanzonline.bmf.gv.at/fon/ws/uebermittlungSonderausgaben">`,
		"<Info_Daten>", "<Fastnr_Fon_Tn>123456789</Fastnr_Fon_Tn>", "<Fastnr_Org>123456789</Fastnr_Org>", "</Info_Daten>",
		"<MessageSpec>", "<MessageRefId>", "<Timestamp>", "<Uebermittlungsart>FF</Uebermittlungsart>", "<Zeitraum>2025</Zeitraum>", "</MessageSpec>",
		`<Sonderausgaben Uebermittlungs_Typ="E">`, "<RefNr>2025-00001</RefNr>", "<Betrag>999999.99</Betrag>", "<vbPK>",
		`<Sonderausgaben Uebermittlungs_Typ="E">`, "<Betrag>0.01</Betrag>",
		`<Sonderausgaben Uebermittlungs_Typ="S">`, "<RefNr>2025-00003</RefNr>", "</Sonderausgaben>",
		`<Sonderausgaben Uebermittlungs_Typ="A">`, "<RefNr>2025-00004</RefNr>", "<Betrag>50.00</Betrag>", "</Sonderausgaben>", "</SonderausgabenUebermittlung>"}
	at := 0
	for _, part := range order {
		i := strings.Index(text[at:], part)
		if i < 0 {
			t.Fatalf("%q missing or out of order in\n%s", part, text)
		}
		at += i + len(part)
	}
	patterns := map[string]*regexp.Regexp{
		"RefNr": regexp.MustCompile(`^[0-9a-zA-Z\-\\/]{1,23}$`), "Betrag": regexp.MustCompile(`^\d{1,6}(\.\d{1,2})?$`),
		"vbPK": regexp.MustCompile(`^[0-9a-zA-Z+/=]{172}$`), "MessageRefId": regexp.MustCompile(`^[0-9a-zA-Z\-]{1,36}$`),
	}
	for name, pattern := range patterns {
		for _, m := range regexp.MustCompile("<"+name+">([^<]*)</"+name+">").FindAllStringSubmatch(text, -1) {
			if !pattern.MatchString(m[1]) {
				t.Fatalf("%s %q does not match the schema", name, m[1])
			}
		}
	}
	// Two first transmissions and a change carry an amount; the cancellation none.
	if strings.Count(text, "<Betrag>") != 3 || strings.Count(text, "<vbPK>") != 2 {
		t.Fatalf("a cancellation carries an amount or a change an identifier:\n%s", text)
	}
	// Line breaks inside, which a lenient decoder skips, make no identifier.
	broken := strings.Repeat("A", 84) + "\n\n" + strings.Repeat("A", 84) + "\n\n"
	// 'B' before the padding leaves bits set that a canonical encoding clears.
	// 127 bytes are not a ciphertext of the register's key.
	if !validVBPK(inventedKey('A')) || validVBPK(strings.Repeat("A", 170)+"==") || validVBPK(inventedKey('B')) || validVBPK(inventedKey('A')[1:]) || validVBPK(strings.Repeat("!", 172)) || validVBPK(broken) {
		t.Fatal("identifier check")
	}
}

// A format-1 run is compared in the shape it was saved in: no contact on its
// exclusions and no identifier on its lines.
func TestLegacySnapshotKeepsItsShape(t *testing.T) {
	var snapshot donationSnapshot
	snapshot.Format, snapshot.Veranstaltung, snapshot.Meldezeitraum, snapshot.SummeCent = "BONFIRE-Spendenpruefung/2", "e", "2025", 500
	snapshot.Ausgeschlossen = []excludedDonation{{Vorgang: "a", Grund: incompleteDonor, Kontakt: "c"}}
	line := donationLine{Vorgang: "b", Datum: "2025-01-02", Revision: 1, BetragCent: 500, Kontakt: "c"}
	line.Person.Vorname, line.Person.Nachname, line.Person.Geburtsdatum, line.Person.VBPK = "Invented", "Donor", "1970-01-01", inventedKey('A')
	snapshot.Spenden = []donationLine{line}
	raw, err := json.Marshal(legacyOf(snapshot))
	if err != nil {
		t.Fatal(err)
	}
	want := `{"Format":"BONFIRE-Spendenpruefung/1","Veranstaltung":"e","Meldezeitraum":"2025",` +
		`"Spenden":[{"Vorgang":"b","Datum":"2025-01-02","Revision":1,"BetragCent":500,"Person":{"Vorname":"Invented","Nachname":"Donor","Geburtsdatum":"1970-01-01"}}],` +
		`"Ausgeschlossen":[{"Vorgang":"a","Grund":"` + incompleteDonor + `"}],"SummeCent":500}`
	if string(raw) != want {
		t.Fatalf("format 1 is\n%s\nwant\n%s", raw, want)
	}
}
