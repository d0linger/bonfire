package main

import (
	"strings"
	"testing"
	"time"
)

func TestReprintAuditIdentifiesOriginalInBothFeeds(t *testing.T) {
	f := newTxFixture(t)
	call := func(fn endpoint, path string, body any) any {
		t.Helper()
		result, err := f.request(t.Context(), fn, path, body)
		if err != nil {
			t.Fatal(err)
		}
		return result
	}
	const day = "2319-09-12"
	year := call(f.app.years, "/api/years", fiscalYear{Name: "Print audit year", Starts: day, Ends: day}).(fiscalYear)
	makeEvent := func(name string) string {
		return call(f.app.events, "/api/events", event{Name: name, Starts: day, Ends: day, Year: year.ID}).(event).ID
	}
	other := makeEvent("Other workspace")
	f.event = makeEvent("Reprint workspace")
	const private = "protected-fixture-sponsor"
	receipt := printLog{ID: uuid(), Subject: private, At: time.Now().UTC().Truncate(time.Microsecond)}
	seedOriginal := func(subject string, number int64) {
		t.Helper()
		f.value(`INSERT INTO originals(event,subject,number,pdf,docx,snapshot)
			VALUES($1,$2,$3,'synthetic','synthetic','{}') RETURNING number::text`, f.event, subject, number)
	}
	seedOriginal(private, 411)
	seedOriginal(receipt.ID, 412) // A legacy document can have the same UUID as a print receipt.
	call(f.app.syncEvent, "/api/online?event="+f.event, request{Prints: []printLog{receipt}})
	f.value(`INSERT INTO audit(event,username,action,subject) VALUES($1,'leitung','Nachdruck',$2) RETURNING id::text`, f.event, receipt.ID)
	f.value(`INSERT INTO audit(event,username,action,subject) VALUES($1,'leitung','Nachdruck',$2) RETURNING id::text`, f.event, "private-legacy-subject")
	f.value(`INSERT INTO audit(event,username,action,subject) VALUES($1,'leitung','Nachdruck',$2) RETURNING id::text`, other, printAuditPrefix+receipt.ID)

	readSubjects := func() ([]string, []string) {
		t.Helper()
		var tail, central []string
		for _, row := range call(f.app.manage, "/api/manage", map[string]string{"Action": "audit"}).([]map[string]any) {
			if row["action"] == "Nachdruck" {
				tail = append(tail, row["subject"].(string))
			}
		}
		for _, row := range call(f.app.adminAudit, "/api/admin/audit?event="+f.event+"&action=Reprint", nil).(map[string]any)["rows"].([]auditEntry) {
			central = append(central, row.Subject)
		}
		return tail, central
	}
	tail, central := readSubjects()
	for _, subjects := range [][]string{tail, central} {
		found := make(map[string]int)
		for _, subject := range subjects {
			if strings.HasPrefix(subject, "ref-") && len(subject) == len("ref-")+64 {
				subject = "protected reference"
			}
			found[subject]++
		}
		if len(subjects) != 3 || found["Document #411"] != 1 || found["Document #412"] != 1 || found["protected reference"] != 1 {
			t.Fatal("Expected the current and historical document numbers and one protected legacy reference")
		}
	}
	f.event = other
	tail, central = readSubjects()
	for _, subjects := range [][]string{tail, central} {
		if len(subjects) != 1 || subjects[0] != auditWithheld {
			t.Fatal("A print receipt from a different workspace must stay withheld")
		}
	}
}
