package main

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"strings"
	"testing"
)

func TestEntryValidationPreservesFinancialContracts(t *testing.T) {
	const day = "2029-07-31"
	simple := func(kind string, d data) op {
		d.Date = day
		d.Label = "Synthetic record"
		return op{ID: uuid(), Target: uuid(), Seq: 1, Kind: kind, Data: d}
	}
	income := simple("income", data{Amount: amount(0), Account: "cash"})
	bill := simple("sponsorship", data{Amount: amount(3750), Lines: []position{{Description: "Program listing", UnitCents: 2500, QuantityMilli: 1500}}})
	period := simple("period", data{To: day})
	approved := simple("price", data{Amount: amount(180), Unit: "0.25 L", Category: "Drinks", Status: "Freigegeben"})
	cn := simple("count", data{Amount: amount(500), Phase: "Anfang", Wallet: "north", Pieces: map[string]int64{"500": 1}})
	cn.Target = countKey("count", "north", "Anfang")
	pooled := simple("count", data{Amount: amount(500), Phase: "Ende", Fields: map[string]string{"countScope": "all", "countMode": "amount"}})
	pooled.Target = countKey("count", "", "Ende")
	supply := simple("supply", data{Amount: amount(500), Wallet: "north", Account: "safe", To: "north"})
	reserve := simple("reserve", data{Amount: amount(500), Pieces: map[string]int64{"500": 1}})
	reserve.Target = "coinreserve"
	original := simple("original", sampleInvoice(t, bill.Target, day, 11))
	original.Target = "original:" + bill.Target
	org := simple("organization", data{})
	org.Target = "organization"
	file := []byte("synthetic journal")
	digest := digestHex(file)
	src := simple("import-source", data{Reference: digest, Status: "Journal", File: base64.StdEncoding.EncodeToString(file)})
	src.Target = "source:" + digest
	statement := src
	statement.Data.Status = "Bank"
	dispatch := simple("dispatch", data{Reference: original.Target, Status: "Extern übergeben", Note: "Confirmed in person"})
	dispatch.Target = "dispatch:" + original.Target
	cases := []struct {
		name   string
		valid  op
		change func(*op)
	}{
		{"missing monetary amount", income, func(o *op) { o.Data.Amount = nil }},
		{"over maximum amount", income, func(o *op) { o.Data.Amount = amount(1000000000000) }},
		{"unassigned account", income, func(o *op) { o.Data.Account = "" }},
		{"blank correction", income, func(o *op) { o.Base = 1 }},
		{"retire cash movement", income, func(o *op) { o.Data.Retired = true }},
		{"impossible reporting date", income, func(o *op) { o.Data.Date = "2029-02-29" }},
		{"unexpected reimbursement split", income, func(o *op) { o.Data.Allocations = map[string]int64{"claim": 1} }},
		{"oversized custom field", income, func(o *op) { o.Data.Fields = map[string]string{"note": strings.Repeat("x", 8001)} }},
		{"too many fields", income, func(o *op) {
			o.Data.Fields = map[string]string{}
			for i := range 36 {
				o.Data.Fields[fmt.Sprint(i)] = "value"
			}
		}},
		{"line total mismatch", bill, func(o *op) { o.Data.Amount = amount(3749) }},
		{"fractional item without unit price", bill, func(o *op) { o.Data.Lines = []position{{Description: "Line", QuantityMilli: 1500, UnitCents: -1}} }},
		{"unknown pledge status", bill, func(o *op) { o.Data.Fields = map[string]string{"pledge": "invalid"} }},
		{"inverted period", period, func(o *op) { o.Data.To = "2029-07-30" }},
		{"unknown price approval state", approved, func(o *op) { o.Data.Status = "invalid" }},
		{"missing approved serving unit", approved, func(o *op) { o.Data.Unit = "" }},
		{"unexplained conflicting serving evidence", approved, func(o *op) { o.Data.Fields = map[string]string{"unitA": "0.25 L", "unitB": "0.33 L"} }},
		{"wrong count key", cn, func(o *op) { o.Target = uuid() }},
		{"count without denominations", cn, func(o *op) { o.Data.Pieces = nil }},
		{"unexpected intermediate observation", cn, func(o *op) { o.Data.Fields = map[string]string{"observation": uuid()} }},
		{"invalid pooled count scope", pooled, func(o *op) { o.Data.Fields = map[string]string{"countScope": "several", "countMode": "amount"} }},
		{"wallet assigned to pooled count", pooled, func(o *op) { o.Data.Wallet = "north" }},
		{"reserve attached to bar", reserve, func(o *op) { o.Data.Bar = "north" }},
		{"supply between identical accounts", supply, func(o *op) { o.Data.Account = "north" }},
		{"supply without wallet", supply, func(o *op) { o.Data.Wallet = "" }},
		{"supply to different wallet", supply, func(o *op) { o.Data.Wallet = "south" }},
		{"original without reference", original, func(o *op) { o.Data.Reference = "" }},
		{"changed receipt reference", dispatch, func(o *op) { o.Data.Reference = "other" }},
		{"sent and handed over at once", dispatch, func(o *op) { o.Data.Fields = map[string]string{"way": "post"} }},
		{"unknown way of sending", dispatch, func(o *op) { o.Data.Fields = map[string]string{"way": "pigeon"} }},
		{"changed source digest", src, func(o *op) { o.Data.File = base64.StdEncoding.EncodeToString([]byte("different file")) }},
		{"unknown source role", src, func(o *op) { o.Data.Status = "Statement" }},
		{"changed bank statement digest", statement, func(o *op) { o.Data.File = base64.StdEncoding.EncodeToString([]byte("other statement")) }},
		{"wrong organization identity", org, func(o *op) { o.Target = uuid() }},
		{"unsupported logo", org, func(o *op) { o.Data.File = base64.StdEncoding.EncodeToString([]byte("spreadsheet")) }},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			o := c.valid
			if err := validate(o, true); err != nil {
				t.Fatalf("valid starting record rejected: %v", err)
			}
			c.change(&o)
			if validate(o, true) == nil {
				t.Fatal("invalid record accepted")
			}
		})
	}
}

func TestIssuedDocumentMustMatchBothArchivedFiles(t *testing.T) {
	const day = "2029-07-31"
	good := sampleInvoice(t, uuid(), day, 100)
	cashier := device{ID: uuid(), Donor: true}
	digest := func(encoded string) string {
		t.Helper()
		content, err := base64.StdEncoding.DecodeString(encoded)
		if err != nil {
			t.Fatal(err)
		}
		return digestHex(content)
	}
	pdfHash, docxHash := digest(good.PDF), digest(good.DOCX)
	var snapshot map[string]any
	if err := json.Unmarshal([]byte(good.Note), &snapshot); err != nil {
		t.Fatal(err)
	}
	snapshot["archive"] = map[string]string{"device": cashier.ID, "pdfsha256": pdfHash, "docxsha256": docxHash}
	note, err := json.Marshal(snapshot)
	if err != nil {
		t.Fatal(err)
	}
	good.Note = string(note)
	if _, _, err := checkArchive(cashier, good); err != nil {
		t.Fatal(err)
	}
	for _, c := range []struct {
		name   string
		change func(*data)
	}{
		{"changed subject", func(v *data) { v.Reference = uuid() }},
		{"changed issue date", func(v *data) { v.Date = "2029-08-01" }},
		{"wrong series", func(v *data) { v.Fields = map[string]string{"series": "confirmation"} }},
		{"reminder series for an invoice", func(v *data) { v.Fields = map[string]string{"series": "reminder"} }},
		{"unknown series", func(v *data) { v.Fields = map[string]string{"series": "later"} }},
		{"reminder profile in the invoice series", func(v *data) {
			v.Note = strings.ReplaceAll(v.Note, "invoice_transfer_a4", reminderProfile)
		}},
		{"unknown profile", func(v *data) { v.Note = strings.ReplaceAll(v.Note, "invoice_transfer_a4", "obsolete_profile") }},
		{"incomplete pdf", func(v *data) { v.PDF = base64.StdEncoding.EncodeToString([]byte("%PDF-1.4")) }},
		{"invalid word encoding", func(v *data) { v.DOCX = "??" }},
		{"wrong word format", func(v *data) { v.DOCX = v.PDF }},
		{"wrong issuing device", func(v *data) { v.Note = strings.Replace(v.Note, cashier.ID, uuid(), 1) }},
		{"wrong PDF digest", func(v *data) { v.Note = strings.Replace(v.Note, pdfHash, docxHash, 1) }},
		{"wrong DOCX digest", func(v *data) { v.Note = strings.Replace(v.Note, docxHash, pdfHash, 1) }},
	} {
		t.Run(c.name, func(t *testing.T) {
			changed := good
			c.change(&changed)
			pdf, word, err := checkArchive(cashier, changed)
			if err == nil || pdf != nil || word != nil {
				t.Fatal("mismatched document released")
			}
		})
	}
	// A payment reminder is accepted in its own series, also without donor access.
	reminder := good
	reminder.Note = strings.ReplaceAll(good.Note, "invoice_transfer_a4", reminderProfile)
	reminder.Fields = map[string]string{"series": "reminder"}
	if _, _, err := checkArchive(device{ID: cashier.ID}, reminder); err != nil {
		t.Fatal(err)
	}
}

// The reminder, the confirmation and the invoice of one booking each keep a key of their own.
func TestOriginalSeriesKeepApartKeys(t *testing.T) {
	claim := uuid()
	keys := map[string]bool{}
	for _, series := range []string{"", "confirmation", "reminder"} {
		key := archiveKey(data{Reference: claim, Fields: map[string]string{"series": series}})
		if keys[key] {
			t.Fatalf("series %q shares the key %s", series, key)
		}
		keys[key] = true
	}
	if got := archiveKey(data{Reference: claim, Fields: map[string]string{"series": "reminder", "previous": "17"}}); got != claim+":reminder:after:17" {
		t.Fatalf("corrected reminder key: %s", got)
	}
	// A reminder sent again is a round of its own, and its correction stays in it.
	if got := archiveKey(data{Reference: claim, Fields: map[string]string{"series": "reminder", "round": "2"}}); got != claim+":reminder:2" {
		t.Fatalf("second reminder key: %s", got)
	}
	if got := archiveKey(data{Reference: claim, Fields: map[string]string{"series": "reminder", "round": "2", "previous": "18"}}); got != claim+":reminder:2:after:18" {
		t.Fatalf("corrected second reminder key: %s", got)
	}
	if got := archiveKey(data{Reference: claim, Fields: map[string]string{"round": "2"}}); got != claim {
		t.Fatalf("a round outside the reminders named a key: %s", got)
	}
	if got := archiveKey(data{Reference: claim, Fields: map[string]string{"series": "later"}}); got != claim {
		t.Fatalf("an unknown series named a key: %s", got)
	}
	for profile, series := range map[string]string{"invoice_transfer_a4": "", "payment_confirmation_a4": "confirmation", "donation_confirmation_a4": "confirmation", reminderProfile: "reminder"} {
		if profileSeries(profile) != series {
			t.Fatalf("%s: series %q", profile, profileSeries(profile))
		}
	}
}

// A correction of a payment reminder names a reminder of its own round: a
// correction claiming the next round for the reminder before is no match.
func TestReminderCorrectionStaysInItsRound(t *testing.T) {
	f := newTxFixture(t)
	const day = "2876-04-02"
	year := f.atomic(f.app.years, "/api/years", fiscalYear{Name: "Reminder round test", Starts: day, Ends: day}).(fiscalYear)
	f.event = f.value("SELECT id::text FROM events WHERE general_ledger AND fiscal_year=$1", year.ID)
	if _, err := f.request(t.Context(), f.app.syncEvent, "/api/online?event="+f.event, request{}); err != nil {
		t.Fatal(err)
	}
	issuer := f.value("SELECT id::text FROM devices ORDER BY id LIMIT 1")
	claim := uuid()
	const note = `{"profile":"payment_reminder_a4","subject":"%s"}`
	issue := func(subject string, number int64) {
		f.value(`INSERT INTO originals(event,subject,number,device,pdf,docx,snapshot) VALUES($1,$2,$3,$4,'synthetic','synthetic',$5::jsonb) RETURNING number::text`,
			f.event, subject, number, issuer, fmt.Sprintf(note, claim))
	}
	d := device{ID: issuer, Event: f.event}
	type correction struct {
		round, previous string
		match           bool
	}
	check := func(cases ...correction) {
		t.Helper()
		tx, err := f.owner.Begin(t.Context())
		if err != nil {
			t.Fatal(err)
		}
		defer func() { _ = tx.Rollback(t.Context()) }()
		for _, c := range cases {
			fields := map[string]string{"series": "reminder", "previous": c.previous, "reason": "Typo corrected"}
			if c.round != "" {
				fields["round"] = c.round
			}
			_, match, err := predecessor(t.Context(), tx, d, data{Reference: claim, Note: `{"profile":"payment_reminder_a4"}`, Fields: fields})
			if err != nil || match != c.match {
				t.Fatalf("round %q correcting no. %s: match %v, %v", c.round, c.previous, match, err)
			}
		}
	}
	issue(claim+":reminder", 71)
	check(correction{"", "71", true})
	// Once round 2 is issued, only round 2 is corrected.
	issue(claim+":reminder:2", 72)
	check(
		correction{"", "71", false},
		correction{"2", "72", true},
		correction{"3", "72", false},
		correction{"2", "71", false},
		correction{"", "72", false},
	)
}
