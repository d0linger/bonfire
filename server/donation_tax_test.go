package main

import (
	"bytes"
	"encoding/base64"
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
	// Two valid identifiers, one holding "/" and "+", as real ones may.
	keys := map[string]string{
		"2025-00001": base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{0xff}, 128)),
		"2025-00002": base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{0xfb, 0xef, 0xbe}, 43)[:128]),
	}
	for ref, key := range keys {
		if !validVBPK(key) {
			t.Fatalf("invented identifier of %s is not valid: %s", ref, key)
		}
	}
	file := taxFile{Info: &taxInfo{"123456789", "123456789"},
		Spec: taxSpec{"0123456789abcdef0123456789abcdef", "2026-02-01T10:00:00", "FF", "2025"},
		Records: taxRecords(map[string]int64{"2025-00001": 99999999, "2025-00002": 1, "2025-00004": 5000}, map[string]int64{"2025-00003": 1, "2025-00004": 4000},
			keys)}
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
	// Each record holds what its type requires: a first transmission its
	// number, amount and identifier, a change its number and amount, a
	// cancellation its number alone.
	var decoded struct {
		Records []struct {
			Type   string  `xml:"Uebermittlungs_Typ,attr"`
			RefNr  string  `xml:"RefNr"`
			Betrag *string `xml:"Betrag"`
			VBPK   *string `xml:"vbPK"`
		} `xml:"Sonderausgaben"`
	}
	if err = xml.Unmarshal(body, &decoded); err != nil || len(decoded.Records) != 4 {
		t.Fatalf("records: %v\n%s", err, text)
	}
	for _, r := range decoded.Records {
		wants := map[string][2]bool{"E": {true, true}, "A": {true, false}, "S": {false, false}}[r.Type]
		if r.RefNr == "" || (r.Betrag != nil) != wants[0] || (r.VBPK != nil) != wants[1] {
			t.Fatalf("record %s %s holds the wrong fields:\n%s", r.Type, r.RefNr, text)
		}
		// A first transmission carries its donor's identifier as read in.
		if r.Type == "E" && *r.VBPK != keys[r.RefNr] {
			t.Fatalf("record %s carries %q, not its identifier %q", r.RefNr, *r.VBPK, keys[r.RefNr])
		}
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

func TestTaxPeriodIsAPastYearFrom2017(t *testing.T) {
	for period, want := range map[string]bool{"2017": true, "2025": true, "2016": false, "2026": false, "2027": false, "25": false, "2025 ": false, "": false} {
		if taxPeriodAllowed(period, 2026) != want {
			t.Fatalf("%q: want %v", period, want)
		}
	}
}

func TestOneDonorUnderTwoIdentifiersIsFound(t *testing.T) {
	line := func(given, family, birth, key string) donationLine {
		return donationLine{Person: donationPerson{Vorname: given, Nachname: family, Geburtsdatum: birth, VBPK: key}}
	}
	same := []donationLine{line("Anna", "Invented", "1970-01-02", inventedKey('A')), line("anna\u00a0", " Invented", "1970-01-02", inventedKey('x'))}
	if !sameDonorTwice(same) {
		t.Fatal("one person under two identifiers")
	}
	// The same identifier twice, another person, or a line still without one is not.
	for _, lines := range [][]donationLine{
		{line("Anna", "Invented", "1970-01-02", inventedKey('A')), line("Anna", "Invented", "1970-01-02", inventedKey('A'))},
		{line("Anna", "Invented", "1970-01-02", inventedKey('A')), line("Anna", "Invented", "1971-01-02", inventedKey('x'))},
		{line("Anna", "Invented", "1970-01-02", inventedKey('A')), line("Anna", "Invented", "1970-01-02", "")},
	} {
		if sameDonorTwice(lines) {
			t.Fatalf("not the same donor twice: %+v", lines)
		}
	}
}
