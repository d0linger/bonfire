package main

import (
	"context"
	"encoding/base64"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"
)

// A receipt kept before anyone books it is booked once, by whoever comes first, and its file is the
// booking's supporting document then. Whatever refuses the booking leaves the receipt waiting.
func TestWaitingReceipts(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	const day = "2347-06-03"
	const list, change, noted = "/api/waiting-receipts", "/api/waiting-receipts/change", "synthetic note that no log may hold"
	year := f.atomic(a.years, "/api/years", fiscalYear{Name: "Synthetic waiting", Starts: "2347-01-01", Ends: "2347-12-31"}).(fiscalYear)
	f.event = f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", year.ID)
	f.atomic(a.manage, "/api/manage", map[string]any{"Action": "accounts", "Accounts": false})
	path := "/api/online?event=" + f.event
	photo := func(text string) []byte { return append([]byte{0xff, 0xd8, 0xff}, text...) }
	keep := func(id, name, text string) map[string]any {
		return map[string]any{"ID": id, "Name": name, "File": photo(text), "Preview": photo("small")}
	}
	waiting := func() []waitingReceipt {
		t.Helper()
		out, err := f.request(t.Context(), a.waitingReceipts, list, nil)
		if err != nil {
			t.Fatal(err)
		}
		return out.([]waitingReceipt)
	}
	// What the overview is told with the bookings.
	counted := func() waitingCount {
		t.Helper()
		out, err := f.request(t.Context(), a.syncEvent, path, request{})
		if err != nil {
			t.Fatal(err)
		}
		return waitingCount{out.(map[string]any)["waitingReceipts"].(int), out.(map[string]any)["readReceipts"].(int)}
	}
	count := func() int { return counted().Waiting }
	file := func(id string) *httptest.ResponseRecorder {
		t.Helper()
		r := httptest.NewRequestWithContext(t.Context(), "GET", list+"/file?id="+id, nil)
		r.AddCookie(&http.Cookie{Name: "bonfire_session", Value: f.cookie})
		w := httptest.NewRecorder()
		a.waitingReceiptFile(w, r)
		return w
	}

	first, second := uuid(), uuid()
	// Each answer says how many wait with it.
	add := func(id, name, text string, now int) {
		t.Helper()
		if got := f.atomic(a.addWaitingReceipt, list, keep(id, name, text)); got != (keptReceipt{true, waitingCount{Waiting: now}}) {
			t.Fatalf("the answer for a receipt: %+v, not %d waiting", got, now)
		}
	}
	add(first, " till\u202e.exe ", "the first receipt", 1)
	add(second, "", "the second receipt", 2)
	f.atomic(a.changeWaitingReceipt, change, map[string]any{"ID": first, "Note": " " + noted + " "})
	// Sent once more after a lost answer, it is the same receipt, with the note it has got since.
	add(first, "till.jpg", "the first receipt", 2)
	got := waiting()
	if len(got) != 2 || count() != 2 || got[0].ID != first || got[1].Name != "Receipt" || got[0].Note != noted || string(got[0].Preview) != string(photo("small")) ||
		got[0].By != f.value("SELECT "+accountLabel+" FROM users u WHERE u.name='leitung'") || time.Since(got[0].At) > time.Hour {
		t.Fatalf("the receipts as kept: %+v", got)
	}
	// It opens as a picture and nothing else, whatever its name says.
	w := file(first)
	if w.Code != 200 || w.Body.String() != string(photo("the first receipt")) || w.Header().Get("Content-Type") != "image/jpeg" ||
		w.Header().Get("X-Content-Type-Options") != "nosniff" || w.Header().Get("Cache-Control") != "no-store" ||
		w.Header().Get("Content-Security-Policy") != "default-src 'none'; frame-ancestors 'none'" || !strings.HasSuffix(evidenceFilename(got[0].Name, "image/jpeg"), ".jpg") {
		t.Fatalf("the file of a waiting receipt: %d %v", w.Code, w.Header())
	}
	if code := file(uuid()).Code; code != http.StatusNotFound {
		t.Fatalf("the file of an unknown receipt: %d", code)
	}
	if code := file("no-id").Code; code != http.StatusUnprocessableEntity {
		t.Fatalf("a file without a receipt: %d", code)
	}

	// One photographed without a network keeps the time it was taken; what a wrong clock says does not count.
	late := map[string]time.Duration{uuid(): 50 * time.Hour, uuid(): -time.Hour, uuid(): 370 * 24 * time.Hour}
	for id, ago := range late {
		body := keep(id, "till.jpg", "taken earlier")
		body["At"] = time.Now().Add(-ago)
		f.atomic(a.addWaitingReceipt, list, body)
	}
	for i, r := range waiting() {
		ago := late[r.ID]
		if ago != 50*time.Hour {
			ago = 0
		}
		if (time.Since(r.At)-ago).Abs() > time.Minute || (ago > 0) != (i == 0) {
			t.Fatalf("receipt %d is said to be taken at %v, %v ago", i, r.At, late[r.ID])
		}
	}
	for id := range late {
		f.atomic(a.changeWaitingReceipt, change, map[string]any{"ID": id, "Remove": true})
	}
	// Day, time and amount from the code of a receipt come with it; what no till can have printed is left out, and the receipt kept.
	// Either can be missing, and the change log tells the amount.
	const most = 999999999999
	tomorrow, ahead := time.Now().UTC().Add(20*time.Hour).Format("2006-01-02T15:04"), time.Now().UTC().AddDate(0, 0, 3).Format("2006-01-02T15:04")
	for _, says := range []struct {
		printed string
		amount  int64
		kept    string
		cents   int64
	}{
		{"2026-12-29T17:42", 6930, "2026-12-29T17:42", 6930}, {"2016-01-01T00:00", 0, "2016-01-01T00:00", 0}, {"", most, "", most},
		{tomorrow, 1, tomorrow, 1}, {ahead, 6930, "", 6930}, {"2015-12-31T23:59", 6930, "", 6930}, {"2026-02-30T10:00", -5, "", 0},
		{"2026-12-29T17:42:08Z", most + 1, "", 0}, {"29.12.2026", 6930, "", 6930},
	} {
		id := uuid()
		body := keep(id, "till.jpg", "with a code")
		body["Printed"], body["Amount"] = says.printed, says.amount
		kept, err := f.request(t.Context(), a.addWaitingReceipt, list, body)
		if err != nil {
			t.Fatal(err)
		}
		// Of how many the code gave both is told as well.
		read := 0
		if says.kept != "" && says.cents > 0 {
			read = 1
		}
		if n := kept.(keptReceipt).waitingCount; n.Read != read || counted() != n {
			t.Fatalf("a code that says %q and %d counts as %+v, and with the books as %+v", says.printed, says.amount, n, counted())
		}
		all := waiting()
		if r := all[len(all)-1]; r.ID != id || r.Printed != says.kept || r.Amount != says.cents {
			t.Fatalf("a code that says %q and %d is kept as %q and %d", says.printed, says.amount, r.Printed, r.Amount)
		}
		if told := f.value("SELECT coalesce(changes->'amount'->>'new_value','0') FROM audit WHERE entity_type='waiting_receipts' AND subject=$1", id); told != strconv.FormatInt(says.cents, 10) {
			t.Fatalf("the change log tells the amount %d as %q", says.cents, told)
		}
		if _, err := f.request(t.Context(), a.changeWaitingReceipt, change, map[string]any{"ID": id, "Remove": true}); err != nil {
			t.Fatal(err)
		}
	}
	if r := waiting()[0]; r.Printed != "" || r.Amount != 0 {
		t.Fatalf("a receipt without a code: %+v", r)
	}

	refusedBody := func(text string, with map[string]any) {
		t.Helper()
		body := keep(uuid(), "till.jpg", "refused")
		for name, value := range with {
			body[name] = value
		}
		f.refused(422, text, a.addWaitingReceipt, list, body)
	}
	refusedBody("Attach a PDF, JPEG or PNG file", map[string]any{"File": []byte("<html>")})
	refusedBody("Attach a PDF, JPEG or PNG file", map[string]any{"File": photo(strings.Repeat("x", 4<<20))})
	refusedBody("Attach a PDF, JPEG or PNG file", map[string]any{"File": nil})
	refusedBody("The file name is too long.", map[string]any{"Name": strings.Repeat("ä", 256)})
	refusedBody("Invalid input.", map[string]any{"Preview": []byte("<svg>")})
	refusedBody("Invalid input.", map[string]any{"Preview": photo(strings.Repeat("x", 32<<10))})
	refusedBody("Invalid input.", map[string]any{"ID": "first"})
	refusedBody("Invalid input.", map[string]any{"At": "yesterday"})
	refusedBody("Invalid input.", map[string]any{"Amount": "69,30"})

	f.atomic(a.changeWaitingReceipt, change, map[string]any{"ID": first, "Note": noted + ", changed"})
	f.refused(422, "Invalid input.", a.changeWaitingReceipt, change, map[string]any{"ID": first, "Note": strings.Repeat("ä", 201)})
	f.refused(410, receiptGone, a.changeWaitingReceipt, change, map[string]any{"ID": uuid(), "Note": "gone"})
	if got = waiting(); got[0].Note != noted+", changed" || got[1].Note != "" {
		t.Fatalf("the notes: %+v", got)
	}

	// A booking takes the receipt over in the same request.
	booked := func(receipt, day string) (string, request) {
		target := uuid()
		return target, request{Ops: []op{
			{ID: uuid(), Target: target, Kind: "expense", Data: data{Label: "Synthetic purchase", Date: day, Amount: amount(7550), Method: "Bar"}},
			{ID: uuid(), Target: receipt, Kind: "attachment", Waiting: true, Data: data{Label: "Synthetic purchase", Date: day, Reference: target}},
		}}
	}
	entries := func() string { return f.value("SELECT count(*)::text FROM entries WHERE event=$1", f.event) }
	before := entries()
	_, outside := booked(first, "2348-01-01")
	if _, err := f.request(t.Context(), a.syncEvent, path, outside); err == nil {
		t.Fatal("a booking outside its fiscal year was accepted")
	}
	for what, spoil := range map[string]func(*op){
		"with a file of its own":   func(o *op) { o.Data.File = base64.StdEncoding.EncodeToString(photo("another")) },
		"with a digest of its own": func(o *op) { o.Data.Fields = map[string]string{"sha256": digestHex(photo("another")), "size": "10"} },
		"as another entry":         func(o *op) { o.Kind, o.Data.Amount = "income", amount(100) },
		"as a correction":          func(o *op) { o.Base = 1 },
		"without a receipt's ID":   func(o *op) { o.Target = "organization" },
	} {
		_, sent := booked(first, day)
		spoil(&sent.Ops[1])
		if _, err := f.request(t.Context(), a.syncEvent, path, sent); err == nil {
			t.Fatalf("a waiting receipt was taken %s", what)
		}
	}
	if entries() != before || count() != 2 {
		t.Fatal("a refused booking changed something")
	}
	target, sent := booked(first, day)
	f.atomic(a.syncEvent, path, sent)
	if got = waiting(); len(got) != 1 || got[0].ID != second || count() != 1 {
		t.Fatalf("the booked receipt still waits: %+v", got)
	}
	if code, body := f.evidence(f.event, target, first); code != 200 || body != string(photo("the first receipt")) {
		t.Fatalf("the booking's receipt: %d %q", code, body)
	}
	stored := `SELECT concat_ws(' ',data->'Fields'->>'sha256',data->'Fields'->>'size',data->>'Filename',data->>'Reference') FROM entries WHERE event=$1 AND id=$2 AND kind='attachment'`
	if got, want := f.value(stored, f.event, first), digestHex(photo("the first receipt"))+" 20 "+strings.TrimSpace(" till\u202e.exe ")+" "+target; got != want {
		t.Fatalf("the supporting document says %q, want %q", got, want)
	}
	// The same request again, as after a lost answer, is the same booking.
	after := entries()
	f.atomic(a.syncEvent, path, sent)
	// Another account that books the same receipt is refused with its whole booking.
	_, twice := booked(first, day)
	f.refused(409, receiptGone, a.syncEvent, path, twice)
	f.refused(410, receiptGone, a.changeWaitingReceipt, change, map[string]any{"ID": first, "Note": "late"})
	// And a photo that arrives once more waits for no second booking.
	f.refused(410, receiptGone, a.addWaitingReceipt, list, keep(first, "till.jpg", "the first receipt"))
	if entries() != after || count() != 1 {
		t.Fatal("a receipt was booked or kept twice")
	}

	// It can also go to a booking entered before.
	f.atomic(a.syncEvent, path, request{Ops: []op{{ID: uuid(), Target: second, Kind: "attachment", Waiting: true, Data: data{Label: "Synthetic purchase", Date: day, Reference: target}}}})
	if code, body := f.evidence(f.event, target, second); code != 200 || body != string(photo("the second receipt")) || count() != 0 {
		t.Fatalf("the receipt given to a booking: %d %q", code, body)
	}

	third := uuid()
	f.atomic(a.addWaitingReceipt, list, keep(third, "till.jpg", "the third receipt"))
	f.atomic(a.changeWaitingReceipt, change, map[string]any{"ID": third, "Remove": true})
	f.atomic(a.changeWaitingReceipt, change, map[string]any{"ID": third, "Remove": true})
	// Nor does one that was removed come back with a late repeat.
	f.refused(410, receiptGone, a.addWaitingReceipt, list, keep(third, "till.jpg", "the third receipt"))
	if len(waiting()) != 0 || f.value("SELECT count(*)::text FROM waiting_receipt_files") != "0" {
		t.Fatal("a removed receipt is still there")
	}
	// The log says what was done with each, and holds neither notes nor files.
	if got := f.value(`SELECT string_agg(action,' ' ORDER BY id) FROM audit WHERE subject=$1 AND coalesce(entity_type,'') IN ('waiting_receipts','')`, third); got != "CREATE Beleg zum Verbuchen abgelegt DELETE Wartender Beleg entfernt" {
		t.Fatalf("the log of a removed receipt: %s", got)
	}
	for _, private := range []string{noted, base64.StdEncoding.EncodeToString(photo("the third"))[:12], "7468652074686972642072656365697074"} {
		if got := f.value("SELECT count(*)::text FROM audit WHERE strpos(to_jsonb(audit)::text,$1)>0", private); got != "0" {
			t.Fatalf("%s lines of the log hold %q", got, private)
		}
	}

	// While a receipt is being booked, a late repeat of its upload waits, and then keeps nothing anew.
	fourth := uuid()
	f.atomic(a.addWaitingReceipt, list, keep(fourth, "till.jpg", "the fourth receipt"))
	booking, err := f.owner.Begin(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	defer booking.Rollback(context.Background())
	taken := op{Target: fourth, Kind: "attachment", Waiting: true, Data: data{Label: "Synthetic purchase", Date: day, Reference: target}}
	if err = lockBatchResources(t.Context(), booking, []op{taken}); err != nil {
		t.Fatal(err)
	}
	if err = takeWaitingReceipt(t.Context(), booking, device{Online: true}, &taken); err != nil {
		t.Fatal(err)
	}
	if _, err = booking.Exec(t.Context(), "INSERT INTO entries(event,id,revision,device,kind,data) SELECT event,$2,1,device,kind,data FROM entries WHERE event=$1 AND id=$3", f.event, fourth, second); err != nil {
		t.Fatal(err)
	}
	repeated := make(chan error, 1)
	go func() {
		_, err := f.request(t.Context(), a.addWaitingReceipt, list, keep(fourth, "till.jpg", "the fourth receipt"))
		repeated <- err
	}()
	for i := 0; f.value("SELECT count(*)::text FROM pg_locks WHERE locktype='advisory' AND NOT granted") == "0"; i++ {
		if i > 200 {
			t.Fatal("the repeated upload did not wait for the booking")
		}
		time.Sleep(25 * time.Millisecond)
	}
	if err = booking.Commit(t.Context()); err != nil {
		t.Fatal(err)
	}
	if err = <-repeated; err == nil || err.Error() != receiptGone || count() != 0 {
		t.Fatalf("a receipt booked meanwhile waits again: %v, %d", err, count())
	}

	// A pile nobody books stops growing.
	f.value("WITH pile AS (INSERT INTO waiting_receipts(id,name,size,digest,taken_by) SELECT gen_random_uuid(),'pile',1,sha256('x'),'leitung' FROM generate_series(1,$1::int) RETURNING 1) SELECT count(*)::text FROM pile", mostWaitingReceipts)
	f.refused(409, "Too many receipts are waiting.", a.addWaitingReceipt, list, keep(uuid(), "till.jpg", "one more"))
	f.value("WITH gone AS (DELETE FROM waiting_receipts RETURNING 1) SELECT count(*)::text FROM gone")

	signedIn := func(role string) string {
		t.Helper()
		name := "synthetic-" + role + "-" + uuid()[:8]
		f.value("INSERT INTO users(name,password,role,display_name) VALUES($1,'unused',$2,'Synthetic '||$2) RETURNING name", name, role)
		f.cookie = secret()
		return f.value("INSERT INTO sessions(token,username,expires) VALUES($1,$2,now()+interval '1 hour') RETURNING username", hash(f.cookie), name)
	}
	// An account knows its own ones, however its name is shown.
	first = uuid()
	f.atomic(a.addWaitingReceipt, list, keep(first, "till.jpg", "the first account's"))
	other := signedIn("Write")
	f.atomic(a.addWaitingReceipt, list, keep(uuid(), "till.jpg", "the other account's"))
	if got = waiting(); len(got) != 2 || got[0].Own || !got[1].Own || got[1].By != "Synthetic Write ("+other+")" {
		t.Fatalf("whose the receipts are: %+v", got)
	}

	// Only accounts that keep the books see and change them.
	signedIn("Read")
	f.refused(403, bookkeepOnly, a.waitingReceipts, list, nil)
	f.refused(403, bookkeepOnly, a.addWaitingReceipt, list, keep(uuid(), "till.jpg", "a reader's"))
	f.refused(403, bookkeepOnly, a.changeWaitingReceipt, change, map[string]any{"ID": first, "Remove": true})
	if code := file(first).Code; code != http.StatusForbidden {
		t.Fatalf("a reader opens a waiting receipt: %d", code)
	}
	f.cookie = secret()
	if code := file(first).Code; code != http.StatusUnauthorized {
		t.Fatalf("a waiting receipt opens without a sign-in: %d", code)
	}
}
