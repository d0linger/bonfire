package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
)

const linkPath = "/api/receipt-link"

// behind opens the page behind a link, or sends a receipt there, as someone without an account.
func (f *transactionFixture) behind(link string, body any) (wantedReceipt, error) {
	f.t.Helper()
	method, fn, sent := "GET", endpoint(f.app.openReceiptLink), io.Reader(http.NoBody)
	if body != nil {
		raw, err := json.Marshal(body)
		if err != nil {
			f.t.Fatal(err)
		}
		method, fn, sent = "POST", f.app.takeLinkedReceipt, bytes.NewReader(raw)
	}
	r := httptest.NewRequestWithContext(f.t.Context(), method, linkPath, sent)
	r.Header.Set("X-Bonfire-Link", link)
	out, err := fn(r.Context(), httptest.NewRecorder(), r)
	if err != nil {
		return wantedReceipt{}, err
	}
	return out.(wantedReceipt), nil
}

// allowLinks allows links for a test, and takes that and what came back after it: the tests share one database.
func (f *transactionFixture) allowLinks(allowed bool) {
	f.t.Helper()
	f.t.Cleanup(func() {
		for _, sql := range []string{"UPDATE session_policy SET receipt_links=false", "DELETE FROM receipt_requests", "DELETE FROM waiting_receipts"} {
			if _, err := f.owner.Exec(context.Background(), sql); err != nil {
				f.t.Error(err)
			}
		}
	})
	f.atomic(f.app.allowReceiptLinks, "/api/admin/receipt-links", map[string]any{"Allowed": allowed, "CurrentPassword": os.Getenv("BONFIRE_ADMIN_PASSWORD")})
}

// Whoever keeps the books asks for a receipt with a link. Someone without an account sends it, and it waits at its booking
// until it is accepted there. A link that is used up, replaced, withdrawn, late or switched off opens nothing.
func TestReceiptRequests(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	const path, changes, list, change = "/api/receipt-requests", "/api/events/entries", "/api/waiting-receipts", "/api/waiting-receipts/change"
	const noted = "synthetic words that no log may hold"
	year := f.atomic(a.years, "/api/years", fiscalYear{Name: "Synthetic requests", Starts: "1984-01-01", Ends: "1984-12-31"}).(fiscalYear)
	fair := f.atomic(a.events, "/api/events", event{Name: "Synthetic asked fair", Year: year.ID, Starts: "1984-06-01", Ends: "1984-06-02"}).(event).ID
	ledger := f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", year.ID)
	f.event = ledger
	f.atomic(a.manage, "/api/manage", map[string]any{"Action": "accounts", "Accounts": false})
	contact := uuid()
	f.mustBook(ledger, op{ID: uuid(), Target: contact, Kind: "contact", Data: data{Label: "Synthetic fuel station", Date: "1984-01-02"}})
	enter := func(kind, label string, more data) string {
		t.Helper()
		id := uuid()
		more.Label, more.Amount, more.Method = label, amount(12345), "Bar"
		if more.Date == "" {
			more.Date = "1984-03-02"
		}
		f.mustBook(ledger, op{ID: uuid(), Target: id, Kind: kind, Data: more})
		return id
	}
	photo := func(text string) []byte { return append([]byte{0xff, 0xd8, 0xff}, text...) }
	receipt := func(text string) map[string]any {
		return map[string]any{"Name": "photo.jpg", "File": photo(text), "Preview": photo("small"), "Note": " " + noted + " "}
	}
	wants := func(booking string) map[string]any { return map[string]any{"Event": ledger, "Booking": booking} }
	ask := func(booking string) (string, wantedReceipt) {
		t.Helper()
		raw, err := json.Marshal(f.atomic(a.askForReceipt, path, wants(booking)))
		if err != nil {
			t.Fatal(err)
		}
		var made struct {
			Secret, Address, From, Title, Partner, Day, Until string
			Received                                          bool
		}
		if err = json.Unmarshal(raw, &made); err != nil || len(made.Secret) != 32 || made.Address != "http://localhost:8137" {
			t.Fatalf("the link as the page gets it: %s", raw)
		}
		return made.Secret, wantedReceipt{From: made.From, Title: made.Title, Partner: made.Partner, Day: made.Day, Until: made.Until, Received: made.Received}
	}
	shown := func(w wantedReceipt) wantedReceipt {
		return wantedReceipt{From: w.From, Title: w.Title, Partner: w.Partner, Day: w.Day, Until: w.Until, Received: w.Received}
	}
	over := func(what, link string) {
		t.Helper()
		for _, body := range []any{nil, receipt("too late")} {
			if _, err := f.behind(link, body); !errors.Is(err, linkOver) {
				t.Fatalf("%s: a link still works: %v", what, err)
			}
		}
	}
	// What the page is told of the requests, and how many receipts wait beside them.
	told := func(space string) (asked []askedReceipt, allowed bool, others int) {
		t.Helper()
		out, err := f.request(t.Context(), a.syncEvent, "/api/online?event="+space, request{})
		if err != nil {
			t.Fatal(err)
		}
		all := out.(map[string]any)
		others = all["waitingReceipts"].(int)
		waiting, err := f.request(t.Context(), a.waitingReceipts, list, nil)
		if err != nil || len(waiting.([]waitingReceipt)) != others {
			t.Fatalf("%d receipts are counted, the list has %v, %v", others, waiting, err)
		}
		return all["receiptRequests"].([]askedReceipt), all["receiptLinks"].(bool), others
	}
	count := func(query string, args ...any) string { return f.value("SELECT count(*)::text FROM "+query, args...) }
	deleted := func(booking string) {
		t.Helper()
		f.atomic(a.changeEventEntry, changes, eventEntryChange{Event: ledger, Target: booking, Request: uuid(), Action: "remove", Reason: "Entered twice", Revision: 1})
	}

	fuel := enter("expense", "Synthetic fuel", data{Contact: contact})
	f.refused(403, "Receipts cannot be asked for by link here.", a.askForReceipt, path, wants(fuel))
	f.refused(403, "Check your current password.", a.allowReceiptLinks, "/api/admin/receipt-links", map[string]any{"Allowed": true, "CurrentPassword": "not the password"})
	f.allowLinks(true)
	f.allowLinks(true)
	if policy, err := f.request(t.Context(), a.adminUsers, "/api/admin/users", nil); err != nil || policy.(map[string]any)["receiptLinks"] != true {
		t.Fatalf("the page with the setting says %v, %v", policy, err)
	}

	// Who opens the link sees what whoever made it was shown, and no amount.
	first, made := ask(fuel)
	if want := (wantedReceipt{From: made.From, Title: "Synthetic fuel", Partner: "Synthetic fuel station", Day: "1984-03-02", Until: f.value("SELECT (" + viennaDay + "+14)::text")}); made != want {
		t.Fatalf("the link says %+v, want %+v", made, want)
	}
	got, err := f.behind(first, nil)
	if raw, _ := json.Marshal(got); err != nil || shown(got) != made || bytes.Contains(raw, []byte("12345")) || bytes.Contains(raw, []byte(fuel)) {
		t.Fatalf("behind the link: %s, %v", raw, err)
	}
	if asked, allowed, _ := told(ledger); !allowed || len(asked) != 1 || asked[0].Booking != fuel || asked[0].Event != ledger || asked[0].Came != nil || asked[0].Over || asked[0].Until != made.Until ||
		asked[0].By != f.value("SELECT "+accountLabel+" FROM users u WHERE u.name='leitung'") {
		t.Fatalf("the page is told %+v, %t", asked, allowed)
	}
	// A new link takes the place of the one before. Nobody gets in without one.
	link, _ := ask(fuel)
	over("replaced", first)
	over("none", "")
	over("invented", strings.Repeat("0", 32))
	if count("receipt_requests WHERE token=$1", hash(link)) != "1" || count("receipt_requests r WHERE strpos(r::text,$1)>0", link) != "0" {
		t.Fatal("more than the digest of the secret is stored")
	}

	for name, wrong := range map[string]struct {
		with map[string]any
		want string
	}{
		"no file": {map[string]any{"File": nil}, "Attach a PDF, JPEG or PNG file"}, "a page": {map[string]any{"File": []byte("<html>")}, "Attach a PDF, JPEG or PNG file"},
		"too large": {map[string]any{"File": photo(strings.Repeat("x", 4<<20))}, "Attach a PDF, JPEG or PNG file"}, "far too large": {map[string]any{"File": photo(strings.Repeat("x", 5<<20))}, "Invalid input."},
		"a long name": {map[string]any{"Name": strings.Repeat("ä", 256)}, "The file name is too long."}, "a long note": {map[string]any{"Note": strings.Repeat("ä", 201)}, "Invalid input."},
		"another picture": {map[string]any{"Preview": []byte("<svg>")}, "Invalid input."}, "an ID of its own": {map[string]any{"ID": uuid()}, "Invalid input."},
	} {
		body := receipt("refused")
		for key, value := range wrong.with {
			body[key] = value
		}
		if _, err := f.behind(link, body); err == nil || !strings.Contains(err.Error(), wrong.want) {
			t.Errorf("%s: %v", name, err)
		}
	}
	// It is there whole or not at all, and the same one sent again is no second one.
	sends := func(link string) endpoint {
		return func(ctx context.Context, w http.ResponseWriter, r *http.Request) (any, error) {
			r.Header = http.Header{"X-Bonfire-Link": {link}}
			return a.takeLinkedReceipt(ctx, w, r)
		}
	}
	if got := f.atomic(sends(link), linkPath, receipt("the receipt")).(wantedReceipt); !got.Received || got.Title != made.Title {
		t.Fatalf("the answer for a receipt: %+v", got)
	}
	f.atomic(sends(link), linkPath, receipt("another one"))
	if got, err = f.behind(link, nil); err != nil || !got.Received {
		t.Fatalf("the link opened again: %+v, %v", got, err)
	}
	asked, _, others := told(ledger)
	if len(asked) != 1 || asked[0].Came == nil || asked[0].Name != "photo.jpg" || asked[0].Note != noted || others != 0 {
		t.Fatalf("the page is told %+v, and %d others", asked, others)
	}
	came := asked[0].ID
	if got := f.value("SELECT taken_by FROM waiting_receipts WHERE id=$1", came); got != "leitung" {
		t.Fatalf("the receipt belongs to %s", got)
	}
	f.refused(409, "The receipt has arrived.", a.askForReceipt, path, wants(fuel))
	withdrawn := wants(fuel)
	withdrawn["Withdraw"] = true
	f.refused(409, "The receipt has arrived.", a.askForReceipt, path, withdrawn)

	// Its booking takes it over as it takes any other, and the link is used up.
	accept := request{Ops: []op{{ID: uuid(), Target: came, Kind: "attachment", Waiting: true, Data: data{Label: "Synthetic fuel", Date: "1984-03-02", Reference: fuel}}}}
	f.atomic(a.syncEvent, "/api/online?event="+ledger, accept)
	if code, body := f.evidence(ledger, fuel, came); code != 200 || body != string(photo("the receipt")) {
		t.Fatalf("the booking's receipt: %d %q", code, body)
	}
	over("accepted", link)
	f.refused(409, "This booking has a receipt by now.", a.askForReceipt, path, wants(fuel))

	// One that is not the right one is refused, and another asked for. Withdrawn, a link ends, once and for all.
	hose := enter("expense", "Synthetic hose", data{Fields: map[string]string{"issuer": "Synthetic dealer"}})
	link, made = ask(hose)
	if made.Partner != "Synthetic dealer" {
		t.Fatalf("an issuer as typed is given as %q", made.Partner)
	}
	if _, err = f.behind(link, receipt("the wrong one")); err != nil {
		t.Fatal(err)
	}
	asked, _, _ = told(ledger)
	f.atomic(a.changeWaitingReceipt, change, map[string]any{"ID": asked[0].ID, "Remove": true})
	over("refused", link)
	link, _ = ask(hose)
	withdrawn["Booking"] = hose
	f.atomic(a.askForReceipt, path, withdrawn)
	f.atomic(a.askForReceipt, path, withdrawn)
	over("withdrawn", link)

	// Any other receipt for the booking ends it too, but not one that came before.
	attach := func(booking string) {
		t.Helper()
		file := uuid()
		raw := photo("handed over")
		fields := map[string]string{"sha256": digestHex(raw), "size": fmt.Sprint(len(raw))}
		stored := map[string]string{"sha256": fields["sha256"], "size": fields["size"], "revision": "1"}
		f.mustBook(ledger, op{ID: uuid(), Target: file, Kind: "attachment", Data: data{Label: "Synthetic receipt", Date: "1984-03-02", Reference: booking, Filename: "own.jpg", Fields: fields}},
			op{ID: uuid(), Target: countKey("file", file, "1"), Kind: "attachment-file", Data: data{Label: "Synthetic receipt", Date: "1984-03-02", Reference: file, File: base64.StdEncoding.EncodeToString(raw), Fields: stored}})
	}
	link, _ = ask(hose)
	attach(hose)
	over("with a receipt", link)
	lamp := enter("outlay", "Synthetic lamp", data{})
	link, _ = ask(lamp)
	if _, err = f.behind(link, receipt("came first")); err != nil {
		t.Fatal(err)
	}
	attach(lamp)
	if asked, _, _ = told(ledger); len(asked) != 1 || asked[0].Booking != lamp {
		t.Fatalf("a receipt that came is no longer shown: %+v", asked)
	}

	// While the workspace is closed it rests, and what came waits among the others: nothing can be booked there.
	closed := func(closed bool) {
		t.Helper()
		if _, err := f.owner.Exec(t.Context(), "UPDATE event_records SET closed=$2 WHERE id=$1", ledger, closed); err != nil {
			t.Fatal(err)
		}
	}
	rope := enter("expense", "Synthetic rope", data{})
	link, _ = ask(rope)
	closed(true)
	over("closed", link)
	if asked, _, others = told(fair); len(asked) != 0 || others != 1 {
		t.Fatalf("with a closed cashbook: %+v, %d others", asked, others)
	}
	f.refused(403, "Entry is locked.", a.askForReceipt, path, wants(hose))
	closed(false)
	if asked, _, others = told(fair); len(asked) != 2 || others != 0 {
		t.Fatalf("open again: %+v, %d others", asked, others)
	}
	// So it is while the period of its booking is approved.
	early, january := enter("expense", "Synthetic early", data{Date: "1984-01-20"}), balanceEntry("period", "1984-01-01", 0)
	january.Data.To = "1984-01-31"
	f.mustBook(ledger, balanceEntry("opening", "1984-01-01", 20000), balanceEntry("actual", "1984-01-31", 20000-12345), january)
	approve := func(action, reason string) {
		t.Helper()
		if _, err := f.request(t.Context(), a.manage, "/api/manage", map[string]string{"Action": action, "Target": january.Target, "Reason": reason}); err != nil {
			t.Fatal(err)
		}
	}
	resting, _ := ask(early)
	approve("period-close", "")
	over("approved", resting)
	f.refused(409, inApprovedPeriod, a.askForReceipt, path, wants(early))
	approve("period-open", "A receipt is missing")
	if _, err = f.behind(resting, receipt("for January")); err != nil {
		t.Fatalf("reopened: %v", err)
	}
	approve("period-close", "")
	if asked, _, others = told(fair); len(asked) != 2 || others != 1 {
		t.Fatalf("with an approved period: %+v, %d others", asked, others)
	}
	waits := f.value("SELECT id::text FROM receipt_requests WHERE entry=$1", early)
	f.atomic(a.changeWaitingReceipt, change, map[string]any{"ID": waits, "Remove": true})

	// It goes along with a booking that is moved, and ends with one that is deleted: what came stays.
	f.atomic(a.changeEventEntry, changes, eventEntryChange{Event: ledger, Target: rope, Request: uuid(), Action: "move", Destination: fair, Reason: "Belongs there", Revision: 1})
	if got, err = f.behind(link, nil); err != nil || got.event != fair || got.Title != "Synthetic rope" {
		t.Fatalf("after a move: %+v, %v", got, err)
	}
	f.atomic(a.changeWaitingReceipt, change, map[string]any{"ID": asked[0].ID, "Remove": true})
	tape, glue := enter("expense", "Synthetic tape", data{}), enter("expense", "Synthetic glue", data{})
	link, _ = ask(tape)
	deleted(tape)
	over("deleted", link)
	link, _ = ask(glue)
	if _, err = f.behind(link, receipt("without a booking")); err != nil {
		t.Fatal(err)
	}
	deleted(glue)
	if _, _, others = told(ledger); others != 1 {
		t.Fatalf("%d receipts wait after their booking was deleted", others)
	}

	// After its last day it opens nothing, and the page says so.
	paint := enter("expense", "Synthetic paint", data{})
	link, _ = ask(paint)
	day := func(until string) {
		t.Helper()
		if _, err := f.owner.Exec(t.Context(), "UPDATE receipt_requests SET until="+until+" WHERE entry=$1", paint); err != nil {
			t.Fatal(err)
		}
	}
	day(viennaDay)
	if _, err = f.behind(link, nil); err != nil {
		t.Fatalf("on its last day: %v", err)
	}
	day(viennaDay + "-1")
	over("late", link)
	late := func() (over bool) {
		asked, _, _ := told(ledger)
		for _, q := range asked {
			over = over || q.Booking == paint && q.Over
		}
		return over
	}
	if !late() {
		t.Fatal("the page does not say that a link is too old")
	}
	link, _ = ask(paint)
	if late() {
		t.Fatal("a new link is too old")
	}

	// A receipt that waited from the time of offline entry ends the request too, once someone takes it over.
	gloves, retired, earlier := enter("expense", "Synthetic gloves", data{}), uuid(), uuid()
	wanted, _ := ask(gloves)
	f.value("INSERT INTO devices(id,username,event,name,secret,expires) VALUES($1,'leitung',$2,'Retired device',$3,now()) RETURNING name", retired, ledger, hash(secret()))
	f.value("INSERT INTO operations(id,event,device,seq,digest,target,base,kind,data,outcome) VALUES($1,$2,$3,1,$4,$5,0,'attachment',$6,'Konflikt') RETURNING kind", earlier, ledger, retired, hash(earlier), uuid(),
		data{Label: "Synthetic receipt", Date: "1984-03-02", Reference: gloves, Filename: "earlier.jpg", File: base64.StdEncoding.EncodeToString(photo("earlier"))})
	f.atomic(a.syncEvent, "/api/online?event="+ledger, request{Resolve: earlier, Choice: "übernehmen", Reason: "It is the receipt"})
	over("with a receipt taken over", wanted)

	// While the books can only be read nothing is taken, and nobody out there learns why.
	hold := func(held bool) {
		t.Helper()
		if _, err := f.owner.Exec(t.Context(), map[bool]string{true: "ALTER TABLE waiting_receipts ADD CONSTRAINT synthetic_hold CHECK (false) NOT VALID", false: "ALTER TABLE waiting_receipts DROP CONSTRAINT synthetic_hold"}[held]); err != nil {
			t.Fatal(err)
		}
	}
	hold(true)
	var refused *pgconn.PgError
	if _, err = f.behind(link, receipt("refused by the database")); !errors.As(err, &refused) {
		t.Fatalf("a failure of the database: %v", err)
	}
	hold(false)

	f.refused(422, "Only the receipt of an expense can be asked for.", a.askForReceipt, path, wants(enter("income", "Synthetic income", data{})))
	for _, booking := range []string{tape, contact, "no booking"} {
		f.refused(409, "This entry is no longer available.", a.askForReceipt, path, wants(booking))
	}

	// Who only reads asks for nothing and is told nothing.
	cookie := secret()
	f.value("INSERT INTO users(name,password,role) VALUES('synthetic-requests-1984','unused','Read') RETURNING name")
	f.value("INSERT INTO sessions(token,username,expires) VALUES($1,'synthetic-requests-1984',now()+interval '1 hour') RETURNING username", hash(cookie))
	f.value("INSERT INTO grants_event(event,username) VALUES($1,'synthetic-requests-1984') RETURNING username", ledger)
	reads := func(fn endpoint, path, body string) (any, error) {
		r := httptest.NewRequestWithContext(t.Context(), "POST", path, strings.NewReader(body))
		r.AddCookie(&http.Cookie{Name: "bonfire_session", Value: cookie})
		return fn(t.Context(), httptest.NewRecorder(), r)
	}
	if _, err = reads(a.askForReceipt, path, `{"Event":"`+ledger+`","Booking":"`+paint+`"}`); err != (problem{403, bookkeepOnly}) {
		t.Errorf("asked by a reading account: %v", err)
	}
	if out, err := reads(a.syncEvent, "/api/online?event="+ledger, "{}"); err != nil || out.(map[string]any)["receiptRequests"] != nil {
		t.Errorf("a reading account is told %v, %v", out, err)
	}
	if _, err = reads(a.allowReceiptLinks, "/api/admin/receipt-links", `{"Allowed":false}`); err == nil {
		t.Error("a reading account changed the setting")
	}

	// Switched off, every link ends, and what came waits among the others.
	sand := enter("expense", "Synthetic sand", data{})
	came2, _ := ask(sand)
	// Sent while its workspace is being changed, it waits for that before it takes its turn among the waiting receipts: the change may need that turn itself.
	another, err := a.db.Begin(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	defer another.Rollback(context.Background())
	var changing int
	if err = another.QueryRow(t.Context(), "SELECT pg_backend_pid() FROM events WHERE id=$1 FOR UPDATE", ledger).Scan(&changing); err != nil {
		t.Fatal(err)
	}
	sent := make(chan error, 1)
	go func() {
		_, err := f.behind(came2, receipt("just in time"))
		sent <- err
	}()
	for i := 0; count("pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))", changing) == "0"; i++ {
		if i > 200 {
			t.Fatal("the receipt did not wait for the change")
		}
		time.Sleep(25 * time.Millisecond)
	}
	if err = waitingInTurn(t.Context(), another); err != nil {
		t.Fatal(err)
	}
	if err = another.Commit(t.Context()); err != nil {
		t.Fatal(err)
	}
	if err = <-sent; err != nil {
		t.Fatal(err)
	}
	f.allowLinks(false)
	over("switched off", link)
	if asked, allowed, others := told(ledger); allowed || len(asked) != 0 || others != 2 {
		t.Fatalf("switched off: %+v, %t, %d others", asked, allowed, others)
	}

	// The log tells every step at its booking, and holds neither secrets nor words.
	if got, want := f.value("SELECT string_agg(username||' '||action,', ' ORDER BY id) FROM audit WHERE event=$1 AND subject=$2 AND entity_type IS NULL AND action ILIKE '%beleg%'", ledger, fuel),
		"leitung Beleg per Link angefordert, leitung Beleg per Link angefordert, service/system Angeforderter Beleg eingelangt"; got != want {
		t.Fatalf("the log of a request: %s", got)
	}
	if got := f.value("SELECT string_agg(action,', ' ORDER BY id) FROM (SELECT id,action FROM audit WHERE username='leitung' AND action LIKE 'Belege per Link%' ORDER BY id DESC LIMIT 2) a"); got != "Belege per Link erlaubt, Belege per Link nicht mehr erlaubt" {
		t.Fatalf("the log of the setting: %s", got)
	}
	for _, private := range []string{noted, link, came2, base64.StdEncoding.EncodeToString(photo("just"))[:8]} {
		if got := count("audit WHERE strpos(to_jsonb(audit)::text,$1)>0", private); got != "0" {
			t.Fatalf("%s lines of the log hold %q", got, private)
		}
	}
}
