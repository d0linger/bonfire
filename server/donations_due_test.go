package main

import (
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
)

// The report on last year's donations: what is left to do for it, and a
// donation someone decided is not to be reported. Every name is invented.
func TestDonationReportDue(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	const day = "2351-05-04"
	year := f.atomic(a.years, "/api/years", fiscalYear{Name: "Synthetic donors", Starts: "2351-01-01", Ends: "2351-12-31"}).(fiscalYear)
	ledger := f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", year.ID)
	f.event = ledger
	due := func() *donationsDue {
		t.Helper()
		tx, err := f.owner.Begin(t.Context())
		if err != nil {
			t.Fatal(err)
		}
		defer tx.Rollback(t.Context())
		found, err := donationsDueOf(t.Context(), tx, 2351)
		if err != nil {
			t.Fatal(err)
		}
		return found
	}
	if got := due(); got != nil {
		t.Fatalf("a year without donations: %+v", got)
	}
	fair := f.atomic(a.events, "/api/events", event{Name: "Synthetic closed fair", Year: year.ID, Starts: day, Ends: day}).(event).ID
	donor := uuid()
	gift := func(label string, more data) op {
		more.Label, more.Date, more.Amount, more.Method = label, day, amount(5000), "Bar"
		return op{ID: uuid(), Target: uuid(), Kind: "donation", Data: more}
	}
	complete, anonymous := gift("Synthetic complete", data{Contact: donor}), gift("Synthetic anonymous", data{Status: "Anonym"})
	inText, company := gift("Spende Mira Beispiel, 04.05.1980", data{}), gift("Beispiel GmbH", data{})
	f.mustBook(ledger, op{ID: uuid(), Target: donor, Kind: "contact", Data: data{Label: "Synthetic donor 2351", Date: day,
		Fields: map[string]string{"given": "Karl", "family": "Beispiel", "birth": "1970-02-03"}}}, complete, anonymous, inText, company)
	closed := gift("Synthetic gift at the fair", data{})
	f.mustBook(fair, closed)
	f.value("UPDATE events SET closed=true WHERE id=$1 RETURNING name", fair)
	got := due()
	slices.Sort(got.Open)
	if got == nil || got.Year != "2351" || got.Until != "2352-02-29" || got.Total != 5 || got.Ready != 1 || got.Settled != 1 || got.Ledger != ledger || got.FiscalYear != year.ID ||
		!slices.Equal(got.Open, []string{"Beispiel GmbH", "Spende Mira Beispiel, 04.05.1980", "Synthetic gift at the fair"}) {
		t.Fatalf("what is left: %+v", got)
	}

	// Beside a donation, open or closed, the cashbook notes that it is not to be reported.
	link := func(space string, donation op, revision string, more data) op {
		more.Label, more.Date, more.Reference = "Donor assignment", day, donation.Target
		more.Fields = map[string]string{"workspace": space, "revision": revision}
		if more.Note == "" {
			more.Note = "Synthetic company"
		}
		return op{ID: uuid(), Target: donorLinkKey(space, donation.Target), Kind: "donor-link", Data: more}
	}
	path := "/api/online?event=" + ledger
	for why, o := range map[string]op{
		"neither donor nor decision": link(fair, closed, "1", data{}),
		"both at once":               link(fair, closed, "1", data{Status: notReported, Contact: donor}),
		"another status":             link(fair, closed, "1", data{Status: "Anonym"}),
		"an open booking's donor":    link(ledger, company, "1", data{Contact: donor}),
		"no reason":                  link(ledger, company, "1", data{Status: notReported, Note: "-"}),
		"no decision to take back":   link(ledger, company, "1", data{Status: "Offen"}),
	} {
		if err := f.book(ledger, o); err == nil {
			t.Fatalf("accepted: %s", why)
		}
	}
	f.refused(409, "has changed", a.syncEvent, path, request{Ops: []op{link(ledger, company, "2", data{Status: notReported})}})
	f.atomicWithBody(a.syncEvent, path, func() any {
		return request{Ops: []op{link(ledger, company, "1", data{Status: notReported}), link(fair, closed, "1", data{Status: notReported, Note: "Synthetic collection"})}}
	})
	read := func() (out struct {
		Daten   donationSnapshot
		SHA256  string
		Details []donationDetail
	}) {
		t.Helper()
		answer, err := f.request(t.Context(), a.donationReports, "/api/donation-reports", donationCommand{Action: "Vorschau", Period: "2351"})
		if err != nil {
			t.Fatal(err)
		}
		raw, err := json.Marshal(answer)
		if err == nil {
			err = json.Unmarshal(raw, &out)
		}
		if err != nil {
			t.Fatal(err)
		}
		return out
	}
	reasons := func() map[string]string {
		out := map[string]string{}
		for _, x := range read().Daten.Ausgeschlossen {
			out[x.Vorgang] = x.Grund
		}
		return out
	}
	if why := reasons(); len(why) != 4 || why[company.Target] != notReported || why[closed.Target] != notReported || why[inText.Target] != incompleteDonor || why[anonymous.Target] != "Anonym" {
		t.Fatalf("reasons: %v", why)
	}
	if n := len(read().Details); n != 4 {
		t.Fatalf("%d donations are described, all but the anonymous one are", n)
	}
	for _, x := range read().Details {
		want := map[string]string{company.Target: "Synthetic company", closed.Target: "Synthetic collection"}[x.Vorgang]
		if x.Vermerk != want || x.BetragCent != 5000 {
			t.Fatalf("beside the snapshot: %+v", x)
		}
	}
	if got = due(); got.Settled != 3 || len(got.Open) != 1 {
		t.Fatalf("after the decisions: %+v", got)
	}
	// Taken back, the donation is asked for again; decided anew, it is not.
	for base, status := range []string{1: "Offen", 2: notReported} {
		if status == "" {
			continue
		}
		back := link(fair, closed, "1", data{Status: status, Note: "Synthetic collection"})
		back.Base = int64(base)
		f.atomicWithBody(a.syncEvent, path, func() any { return request{Ops: []op{back}} })
		want := map[string]string{"Offen": incompleteDonor, notReported: notReported}[status]
		if why := reasons(); why[closed.Target] != want {
			t.Fatalf("%s: %v", status, why)
		}
	}
	// Without donor access such a note shows only that it exists.
	hidden := data{Label: "Donor assignment", Date: day, Status: notReported, Note: "Synthetic company"}
	projectData(&hidden, "donor-link", device{Role: roleAdmin})
	if hidden.Status != "" || hidden.Note != "" {
		t.Fatalf("shown without donor access: %+v", hidden)
	}

	// The note neither holds the booking nor outlives a correction of it.
	tx, err := f.owner.BeginTx(t.Context(), pgx.TxOptions{})
	if err != nil {
		t.Fatal(err)
	}
	free, err := ownOpenBooking(t.Context(), tx, device{User: "leitung", Role: roleAdmin, Event: ledger, Online: true}, company.Target)
	if tx.Rollback(t.Context()); err != nil || !free {
		t.Fatalf("a donation with a note counts as referred to: %v %v", free, err)
	}
	corrected := company
	corrected.ID, corrected.Base, corrected.Data.Amount = uuid(), 1, amount(6000)
	f.mustBook(ledger, corrected)
	if why := reasons(); why[company.Target] != incompleteDonor {
		t.Fatalf("after a correction: %v", why)
	}

	// A donor assigned rests while the workspace is open again; a decision does not.
	f.value("UPDATE events SET closed=false WHERE id=$1 RETURNING name", fair)
	step := func(status, digest, report string) error {
		_, err := f.request(t.Context(), a.donationReports, "/api/donation-reports", donationCommand{Action: status, Period: "2351", Report: report, Request: uuid(), Digest: digest, Reason: "Synthetic review evidence"})
		return err
	}
	if why := reasons(); why[closed.Target] != notReported {
		t.Fatalf("in an open workspace: %v", why)
	}
	report, digest := uuid(), read().SHA256
	for _, status := range []string{"Geprüft", "Exportiert"} {
		if err = step(status, digest, report); err != nil {
			t.Fatalf("%s: %v", status, err)
		}
		if due() == nil {
			t.Fatalf("settled by %s alone", status)
		}
	}
	if err = step("Übermittelt", digest, report); err != nil {
		t.Fatal(err)
	}
	if got = due(); got != nil {
		t.Fatalf("after the transmission: %+v", got)
	}
	// An early run held the donations of its own cashbook alone, which settles nothing for the others.
	payload := f.value("SELECT encode(payload,'hex') FROM donation_reports WHERE id=$1", report)
	early := strings.ReplaceAll(payload, hex.EncodeToString([]byte("Spendenpruefung/2")), hex.EncodeToString([]byte("Spendenpruefung/1")))
	f.value("UPDATE donation_reports SET payload=decode($2,'hex') WHERE id=$1 RETURNING period", report, early)
	if due() == nil {
		t.Fatal("settled by a run of one cashbook alone")
	}
	f.value("UPDATE donation_reports SET payload=decode($2,'hex') WHERE id=$1 RETURNING period", report, payload)

	// Only an account that keeps the books is told, whatever year it is.
	ask := func(session string) (string, error) {
		r := httptest.NewRequest("GET", "/api/donation-reports/due", nil)
		r.AddCookie(&http.Cookie{Name: "bonfire_session", Value: session})
		out, err := a.donationsDue(t.Context(), httptest.NewRecorder(), r)
		raw, _ := json.Marshal(out)
		return string(raw), err
	}
	if out, err := ask(f.cookie); err != nil || out != "null" && !strings.Contains(out, `"Year"`) {
		t.Fatalf("a bookkeeper: %s %v", out, err)
	}
	reader, session := "synthetic-due-2351", secret()
	f.value("INSERT INTO users(name,password,role) VALUES($1,'unused','Read') RETURNING name", reader)
	f.value("INSERT INTO sessions(token,username,expires) VALUES($1,$2,now()+interval '1 hour') RETURNING username", hash(session), reader)
	if out, err := ask(session); err == nil {
		t.Fatalf("a Read account: %s", out)
	}
}
