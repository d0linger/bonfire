package main

import (
	"encoding/base64"
	"errors"
	"fmt"
	"os"
	"strings"
	"testing"
)

// receiptOps attaches an invented photo to a booking, as the page sends it: what the document is, then its file.
func receiptOps(booking, date, content string) (target string, ops []op) {
	raw := append([]byte{0xff, 0xd8, 0xff}, content...)
	target = uuid()
	fields := map[string]string{"sha256": digestHex(raw), "size": fmt.Sprint(len(raw))}
	file := map[string]string{"sha256": fields["sha256"], "size": fields["size"], "revision": "1"}
	return target, []op{
		{ID: uuid(), Target: target, Kind: "attachment", Data: data{Label: "Synthetic receipt", Date: date, Reference: booking, Filename: "till.jpg", Fields: fields}},
		{ID: uuid(), Target: countKey("file", target, "1"), Kind: "attachment-file", Data: data{Label: "Synthetic receipt", Date: date, Reference: target, File: base64.StdEncoding.EncodeToString(raw), Fields: file}},
	}
}

func (f *transactionFixture) refused(code int, text string, fn endpoint, path string, body any) {
	f.t.Helper()
	_, err := f.request(f.t.Context(), fn, path, body)
	var p problem
	if !errors.As(err, &p) || p.code != code || !strings.Contains(p.message, text) {
		f.t.Fatalf("%s: got %v, want %d and %q", path, err, code, text)
	}
}

// A booking is deleted together with its receipts, and comes back with them: in its place, under its number,
// with the slip printed for it. No other booking notices.
func TestDeletedBookingComesBackWithItsReceipts(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	const day = "2342-05-02"
	year := f.atomic(a.years, "/api/years", fiscalYear{Name: "Synthetic comeback", Starts: "2342-01-01", Ends: "2342-12-31"}).(fiscalYear)
	ledger := f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", year.ID)
	f.event = ledger
	f.atomic(a.manage, "/api/manage", map[string]any{"Action": "accounts", "Accounts": false})
	path, entries, removed := "/api/online?event="+ledger, "/api/events/entries", "/api/events/removed?event="+ledger
	var bookings [3]string
	var ops []op
	for i, name := range []string{"first", "middle", "last"} {
		bookings[i] = uuid()
		ops = append(ops, op{ID: uuid(), Target: bookings[i], Kind: "expense", Data: data{Label: "Synthetic " + name, Date: day, Amount: amount(1000 * int64(i+1)), Method: "Bar", Fields: map[string]string{"issuer": "Synthetic shop"}}})
	}
	const content = "synthetic receipt content that no log may hold"
	front, sent := receiptOps(bookings[1], day, content+" front")
	ops = append(ops, sent...)
	reverse, sent := receiptOps(bookings[1], day, content+" back")
	ops = append(ops, sent...)
	other, sent := receiptOps(bookings[0], day, "another booking's")
	ops = append(ops, sent...)
	f.atomic(a.syncEvent, path, request{Ops: ops})
	slips := []slipPrint{}
	for i, id := range bookings {
		slips = append(slips, slipPrint{ID: id, Number: int64(i + 1), Revision: 1})
	}
	f.atomic(a.printSlips, "/api/slips", slipRequest{Event: ledger, Entries: slips})

	// What the page shows: the bookings in their order with their numbers, the slips, how many could come back.
	numbers := func() string {
		return f.value(`SELECT string_agg(concat(e.data->>'Label',':',s.number,'/',s.revision),' ' ORDER BY e.cash_order)
			FROM entries e LEFT JOIN slip_prints s ON (s.event,s.entry)=(e.event,e.id) WHERE e.event=$1 AND e.kind='expense'`, ledger)
	}
	receipts := func(id string) string {
		return f.value("SELECT coalesce(string_agg(concat(data->>'Filename',' ',data->'Fields'->>'sha256',' ',md5(data->>'File')),',' ORDER BY cash_order),'none') FROM entries WHERE event=$1 AND kind='attachment' AND data->>'Reference'=$2", ledger, id)
	}
	back := func() int64 {
		t.Helper()
		out, err := f.request(t.Context(), a.syncEvent, path, request{})
		if err != nil {
			t.Fatal(err)
		}
		return out.(map[string]any)["removed"].(int64)
	}
	list := func() []removedBooking {
		t.Helper()
		out, err := f.request(t.Context(), a.removedBookings, removed, nil)
		if err != nil {
			t.Fatal(err)
		}
		return out.([]removedBooking)
	}
	const before = "Synthetic first:1/1 Synthetic middle:2/1 Synthetic last:3/1"
	// Named as elsewhere: another test may have given the account a display name.
	by := f.value("SELECT " + accountLabel + " FROM users u WHERE u.name='leitung'")
	if got := numbers(); got != before {
		t.Fatalf("the slips as printed: %s", got)
	}
	files := receipts(bookings[1])
	if strings.Count(files, "till.jpg") != 2 {
		t.Fatalf("the receipts as attached: %s", files)
	}

	removal := func(target string, with ...string) map[string]any {
		body := map[string]any{"Action": "remove", "Event": ledger, "Target": target, "Revision": 1, "Request": uuid(), "Reason": "Synthetic double entry"}
		list := []map[string]any{}
		for _, id := range with {
			list = append(list, map[string]any{"Target": id, "Revision": 1, "Request": uuid()})
		}
		if len(list) > 0 {
			body["With"] = list
		}
		return body
	}
	// All of a booking's receipts go with it and nothing else does; a receipt is not deleted on its own.
	f.refused(409, "Other entries or original documents reference this entry.", a.changeEventEntry, entries, removal(bookings[1]))
	f.refused(409, "Other entries or original documents reference this entry.", a.changeEventEntry, entries, removal(bookings[1], front))
	f.refused(409, "Only a wallet's own entries or a booking's receipts", a.changeEventEntry, entries, removal(bookings[1], front, reverse, other))
	f.refused(409, "Only a wallet's own entries or a booking's receipts", a.changeEventEntry, entries, removal(bookings[1], front, reverse, bookings[2]))
	f.refused(409, "Only a wallet's own entries or a booking's receipts", a.changeEventEntry, entries, removal(front, reverse))
	f.refused(409, "Only bookings can be deleted from or moved out of the cashbook.", a.changeEventEntry, entries, removal(front))
	if got := receipts(bookings[1]); got != files || numbers() != before || back() != 0 {
		t.Fatalf("a refused deletion changed something: %s", got)
	}

	remove := removal(bookings[1], front, reverse)
	f.atomic(a.changeEventEntry, entries, remove)
	if got := f.value("SELECT count(*)::text FROM entries WHERE event=$1 AND (id=$2 OR data->>'Reference'=$2)", ledger, bookings[1]); got != "0" {
		t.Fatalf("%s rows of the deleted booking are left", got)
	}
	if got := receipts(bookings[0]); !strings.HasPrefix(got, "till.jpg") {
		t.Fatalf("another booking lost its receipt: %s", got)
	}
	// The change journal says that a file went, and holds none of it.
	encoded := base64.StdEncoding.EncodeToString([]byte("\xff\xd8\xff" + content))[:40]
	if got := f.value("SELECT count(*)::text FROM audit WHERE event=$1 AND entity_type='entries' AND action='DELETE' AND subject=ANY($2)", ledger, []string{front, reverse}); got != "2" {
		t.Fatalf("the change journal has %s deleted receipts", got)
	}
	if got := f.value("SELECT count(*)::text FROM audit WHERE event=$1 AND strpos(to_jsonb(audit)::text,$2)>0", ledger, encoded); got != "0" {
		t.Fatalf("%s audit rows hold a receipt's content", got)
	}
	gone := list()
	if len(gone) != 1 || back() != 1 || gone[0].ID != remove["Request"] || gone[0].Kind != "expense" || gone[0].Data.Label != "Synthetic middle" || !gone[0].Receipts || gone[0].By != by || gone[0].At.IsZero() {
		t.Fatalf("the list of deleted bookings: %+v", gone)
	}
	detail, err := f.request(t.Context(), a.adminDecision, "/api/admin/audit/decision?id="+gone[0].Decision, nil)
	if err != nil || detail.(map[string]string)["explanation"] != "Synthetic double entry" {
		t.Fatalf("the reason of the deletion: %v %v", detail, err)
	}

	bring := map[string]string{"Event": ledger, "Removal": gone[0].ID}
	returned := f.atomic(a.returnBooking, "/api/events/removed", bring).(map[string]string)["ID"]
	if got := numbers(); got != before {
		t.Fatalf("after coming back: %s, want %s", got, before)
	}
	if got := receipts(returned); got != files {
		t.Fatalf("the receipts came back as %s, want %s", got, files)
	}
	if got := f.value("SELECT concat(revision,' ',data->>'Amount',' ',data->'Fields'->>'issuer') FROM entries WHERE event=$1 AND id=$2", ledger, returned); got != "1 2000 Synthetic shop" {
		t.Fatalf("the booking came back as %s", got)
	}
	if got := f.value("SELECT sum(direction*(data->>'Amount')::bigint)::text FROM journal_history WHERE event=$1", ledger); got != "6000" {
		t.Fatalf("the journal's history adds up to %s", got)
	}
	if got := f.value("SELECT count(*)::text FROM audit WHERE event=$1 AND username='leitung' AND action='Gelöschte Buchung erneut erfasst'", ledger); got != "1" {
		t.Fatalf("%s notes that it was entered again", got)
	}
	// Asked once more it is the same booking, not a second one.
	if again := f.atomic(a.returnBooking, "/api/events/removed", bring).(map[string]string)["ID"]; again != returned || numbers() != before || len(list()) != 0 || back() != 0 {
		t.Fatalf("asked again: %s, want %s; still listed %+v", again, returned, list())
	}

	// Deleted once more it is another removal; the earlier one is used up.
	again := removal(returned, f.value("SELECT min(id) FROM entries WHERE event=$1 AND data->>'Reference'=$2", ledger, returned), f.value("SELECT max(id) FROM entries WHERE event=$1 AND data->>'Reference'=$2", ledger, returned))
	f.atomic(a.changeEventEntry, entries, again)
	f.refused(404, "no longer available", a.returnBooking, "/api/events/removed", bring)
	if gone = list(); len(gone) != 1 || gone[0].ID != again["Request"] {
		t.Fatalf("deleted again: %+v", gone)
	}
	// One moved away is not among them, and comes back only from where it went.
	fair := f.atomic(a.events, "/api/events", event{Name: "Synthetic fair", Starts: day, Ends: day, Year: year.ID}).(event)
	move := map[string]any{"Action": "move", "Event": ledger, "Target": bookings[2], "Destination": fair.ID, "Revision": 1, "Request": uuid(), "Reason": "Belongs to the fair"}
	f.atomic(a.changeEventEntry, entries, move)
	if gone = list(); len(gone) != 1 {
		t.Fatalf("a moved booking is listed as deleted: %+v", gone)
	}
	f.refused(404, "no longer available", a.returnBooking, "/api/events/removed", map[string]string{"Event": ledger, "Removal": move["Request"].(string)})
	f.refused(404, "no longer available", a.returnBooking, "/api/events/removed", map[string]string{"Event": fair.ID, "Removal": gone[0].ID})
	f.refused(404, "no longer available", a.returnBooking, "/api/events/removed", map[string]string{"Event": ledger, "Removal": again["With"].([]map[string]any)[0]["Request"].(string)})

	// Another bookkeeper sees who and when, not why; an account that only reads sees none of it.
	for _, role := range []string{roleWrite, "Read"} {
		login := strings.ToLower(role) + "-2342@example.invalid"
		f.atomic(a.editAdminUser, "/api/admin/users/edit", changeAccount{Action: "create", Login: login, Label: "Synthetic " + role, Role: role, Password: secret(), CurrentPassword: os.Getenv("BONFIRE_ADMIN_PASSWORD"), Events: []string{ledger}, Reason: "Synthetic account"})
		mine := f.cookie
		f.cookie = secret()
		f.value("INSERT INTO sessions(token,username,expires) VALUES($1,$2,now()+interval '1 hour') RETURNING username", hash(f.cookie), login)
		if role == roleWrite {
			if gone = list(); len(gone) != 1 || gone[0].Decision != "" || gone[0].By != by {
				t.Fatalf("another bookkeeper's list: %+v", gone)
			}
		} else {
			f.refused(403, "Write access", a.removedBookings, removed, nil)
			f.refused(403, "Write access", a.returnBooking, "/api/events/removed", map[string]string{"Event": ledger, "Removal": gone[0].ID})
		}
		f.cookie = mine
	}
}

// What came between keeps a deleted booking from coming back, as it keeps one from being entered or deleted.
func TestDeletedBookingMeetsTodaysRecords(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	const day = "2343-05-02"
	year := f.atomic(a.years, "/api/years", fiscalYear{Name: "Synthetic later checks", Starts: "2343-01-01", Ends: "2343-12-31"}).(fiscalYear)
	fair := f.atomic(a.events, "/api/events", event{Name: "Synthetic later fair", Starts: day, Ends: "2343-05-31", Year: year.ID}).(event)
	f.event = fair.ID
	f.atomic(a.manage, "/api/manage", map[string]any{"Action": "accounts", "Accounts": false})
	path := "/api/online?event=" + fair.ID
	save := func(ops ...op) {
		t.Helper()
		if _, err := f.request(t.Context(), a.syncEvent, path, request{Ops: ops}); err != nil {
			t.Fatal(err)
		}
	}
	entry := func(kind string, d data) op {
		d.Date = day
		return op{ID: uuid(), Target: uuid(), Kind: kind, Data: d}
	}
	remove := func(o op) map[string]string {
		t.Helper()
		request := uuid()
		if _, err := f.request(t.Context(), a.changeEventEntry, "/api/events/entries", map[string]any{"Action": "remove", "Event": fair.ID, "Target": o.Target, "Revision": 1, "Request": request, "Reason": "Synthetic mistake"}); err != nil {
			t.Fatal(err)
		}
		return map[string]string{"Event": fair.ID, "Removal": request}
	}
	bring := func(removal map[string]string) string {
		t.Helper()
		out, err := f.request(t.Context(), a.returnBooking, "/api/events/removed", removal)
		if err != nil {
			t.Fatal(err)
		}
		return out.(map[string]string)["ID"]
	}
	refused := func(text string, removal map[string]string) {
		t.Helper()
		f.refused(409, text, a.returnBooking, "/api/events/removed", removal)
	}
	till, spare := entry("wallet", data{Label: "Synthetic till"}), entry("wallet", data{Label: "Synthetic spare till"})
	kept, merged, archived := entry("contact", data{Label: "Synthetic kept 2343"}), entry("contact", data{Label: "Synthetic duplicate 2343"}), entry("contact", data{Label: "Synthetic archived 2343"})
	save(till, spare, kept, merged, archived)
	income := func(name, wallet, contact string) op {
		return entry("income", data{Label: "Synthetic " + name, Amount: amount(1500), Method: "Bar", Wallet: wallet, Contact: contact})
	}

	// Its contact was merged into another one, or archived. A slip that names the former contact is
	// not taken over.
	named, unnamed, same := income("merged", "", merged.Target), income("archived", "", archived.Target), income("same", "", kept.Target)
	save(named, unnamed, same)
	f.atomic(a.printSlips, "/api/slips", slipRequest{Event: fair.ID, Entries: []slipPrint{{ID: named.Target, Number: 1, Revision: 1}, {ID: same.Target, Number: 3, Revision: 1}}})
	first, second, slipped := remove(named), remove(unnamed), remove(same)
	for _, change := range []struct {
		query string
		args  []any
	}{
		{"UPDATE directory SET data=data||'{\"Retired\":true}' WHERE id=ANY($1)", []any{[]string{merged.Target, archived.Target}}},
		{"INSERT INTO contact_merge_links(duplicate,kept) VALUES($1,$2)", []any{merged.Target, kept.Target}},
	} {
		if _, err := f.owner.Exec(t.Context(), change.query, change.args...); err != nil {
			t.Fatal(err)
		}
	}
	const contactAndSlips = "SELECT data->>'Contact'||' '||(SELECT count(*) FROM slip_prints s WHERE s.event=e.event AND s.entry=e.id) FROM entries e WHERE event=$1 AND id=$2"
	if got := f.value(contactAndSlips, fair.ID, bring(first)); got != kept.Target+" 0" {
		t.Fatalf("the booking of a merged contact names %s, want the one kept without a slip", got)
	}
	if got := f.value(contactAndSlips, fair.ID, bring(slipped)); got != kept.Target+" 1" {
		t.Fatalf("the booking of an unchanged contact names %s, want its slip too", got)
	}
	refused("The contact of this booking has been archived.", second)

	// The wallet it was on is gone, or was settled.
	stray, cash, counted := income("stray", spare.Target, ""), income("cash", till.Target, ""), income("uncounted", "", "")
	save(stray, cash, counted)
	third, fourth, fifth := remove(stray), remove(cash), remove(counted)
	remove(spare)
	refused("Something this booking names", third)
	count := func(phase string, cents int64) op {
		o := entry("count", data{Label: "Synthetic " + phase, Amount: amount(cents), Wallet: till.Target, Phase: phase, Fields: map[string]string{"countMode": "amount", "countScope": "wallet"}})
		o.Target = countKey("count", till.Target, phase)
		return o
	}
	settled := entry("income", data{Label: "Synthetic settlement", Amount: amount(5000), Method: "Bar", Wallet: till.Target, Reference: "wallet-settlement"})
	settled.Target = "settlement:" + till.Target
	save(count("Anfang", 1000), count("Ende", 6000))
	save(settled)
	refused("This wallet has already been settled.", fourth)

	// The event was closed.
	if _, err := f.owner.Exec(t.Context(), "UPDATE event_records SET closed=true WHERE id=$1", fair.ID); err != nil {
		t.Fatal(err)
	}
	refused("This workspace is closed.", fifth)
	if _, err := f.owner.Exec(t.Context(), "UPDATE event_records SET closed=false WHERE id=$1", fair.ID); err != nil {
		t.Fatal(err)
	}
	bring(fifth)

	// Removed with its wallet, a change top-up is no deleted booking of its own.
	purse := entry("wallet", data{Label: "Synthetic purse"})
	box := entry("account", data{Label: "Synthetic box"})
	topUp := entry("supply", data{Label: "Synthetic change", Amount: amount(500), Account: box.Target, Wallet: purse.Target, To: purse.Target})
	save(purse, box, topUp)
	f.atomic(a.changeEventEntry, "/api/events/entries", map[string]any{"Action": "remove", "Event": fair.ID, "Target": purse.Target, "Revision": 1, "Request": uuid(), "Reason": "Synthetic mistake",
		"With": []map[string]any{{"Target": topUp.Target, "Revision": 1, "Request": uuid()}}})
	out, err := f.request(t.Context(), a.removedBookings, "/api/events/removed?event="+fair.ID, nil)
	if err != nil {
		t.Fatal(err)
	}
	names := []string{}
	for _, b := range out.([]removedBooking) {
		names = append(names, strings.TrimPrefix(b.Data.Label, "Synthetic "))
	}
	if got := strings.Join(names, ","); got != "cash,stray,archived" {
		t.Fatalf("still listed: %s", got)
	}

	// Removed before places were kept, or with the cash checked since, a booking comes back as the latest of its day.
	account := f.atomic(a.fireAccounts, "/api/fire-accounts", map[string]any{"Action": "create", "Name": "Synthetic box 2343"}).(string)
	for since, query := range map[string]string{
		"no place was kept":    "UPDATE entry_removals SET cash_order=NULL WHERE operation=$1 AND $2<>''",
		"the cash was checked": "INSERT INTO balance_checks(id,account,event,counted_on,amount,cash_order,checked_by) SELECT gen_random_uuid(),$2::uuid,event,'" + day + "',0,nextval('cash_posting_order'),'leitung' FROM entry_removals WHERE operation=$1",
	} {
		old := income("old", "", "")
		save(old, income("newer", "", ""))
		removal := remove(old)
		if _, err := f.owner.Exec(t.Context(), query, removal["Removal"], account); err != nil {
			t.Fatal(err)
		}
		if got := f.value("SELECT (cash_order=(SELECT max(cash_order) FROM entries WHERE event=$1))::text FROM entries WHERE event=$1 AND id=$2", fair.ID, bring(removal)); got != "true" {
			t.Fatalf("%s, and the booking is not the latest of its day", since)
		}
	}
}

// A receipt moves to another booking without its file being sent again, and a file kept from before checksums
// were recorded goes with its booking and comes back.
func TestCorrectedReceiptKeepsItsFile(t *testing.T) {
	f := newTxFixture(t)
	a := f.app
	const day = "2344-05-02"
	year := f.atomic(a.years, "/api/years", fiscalYear{Name: "Synthetic receipts", Starts: "2344-01-01", Ends: "2344-12-31"}).(fiscalYear)
	ledger := f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", year.ID)
	f.event = ledger
	f.atomic(a.manage, "/api/manage", map[string]any{"Action": "accounts", "Accounts": false})
	path := "/api/online?event=" + ledger
	wrong, right := uuid(), uuid()
	expense := func(id string) op {
		return op{ID: uuid(), Target: id, Kind: "expense", Data: data{Label: "Synthetic expense", Date: day, Amount: amount(700), Method: "Bar"}}
	}
	receipt, sent := receiptOps(wrong, day, "one receipt")
	f.atomic(a.syncEvent, path, request{Ops: append([]op{expense(wrong), expense(right)}, sent...)})
	file := func() string {
		return f.value("SELECT concat(revision,' ',data->>'Reference'=$3,' ',coalesce(data->>'File','')=$4,' ',data->'Fields'->>'sha256'=$5) FROM entries WHERE event=$1 AND id=$2",
			ledger, receipt, right, sent[1].Data.File, sent[0].Data.Fields["sha256"])
	}
	correct := func(base int64, change func(*data)) []op {
		o := op{ID: uuid(), Target: receipt, Base: base, Kind: "attachment", Data: sent[0].Data}
		o.Data.Reference, o.Data.Note = right, "Synthetic correction"
		o.Data.Fields = map[string]string{"sha256": sent[0].Data.Fields["sha256"], "size": sent[0].Data.Fields["size"]}
		change(&o.Data)
		return []op{o}
	}
	f.atomic(a.syncEvent, path, request{Ops: correct(1, func(*data) {})})
	if got := file(); got != "2 t t t" {
		t.Fatalf("the moved receipt: %s", got)
	}
	if got := f.value("SELECT count(*)::text FROM operations WHERE event=$1 AND target=$2 AND base=1 AND coalesce(data->>'File','')<>''", ledger, receipt); got != "0" {
		t.Fatal("the correction stored the file once more")
	}
	// Naming no file at all, or a size that is not the file's, says nothing about which one it is.
	if _, err := f.request(t.Context(), a.syncEvent, path, request{Ops: correct(2, func(d *data) { d.Fields = nil })}); fmt.Sprint(err) != "The document size and SHA-256 checksum are required." {
		t.Fatalf("a correction that names no file: %v", err)
	}
	// A page opened before still sends the file along, and a new one replaces it.
	again := correct(2, func(*data) {})
	follow := sent[1]
	follow.ID, follow.Target = uuid(), countKey("file", receipt, "3")
	follow.Data.Fields = map[string]string{"sha256": sent[1].Data.Fields["sha256"], "size": sent[1].Data.Fields["size"], "revision": "3"}
	f.atomic(a.syncEvent, path, request{Ops: append(again, follow)})
	if got := file(); got != "3 t t t" {
		t.Fatalf("the receipt sent again: %s", got)
	}
	_, other := receiptOps(right, day, "a better photo")
	replace := correct(3, func(d *data) { d.Fields = other[0].Data.Fields })
	follow = other[1]
	follow.Target, follow.Data.Reference = countKey("file", receipt, "4"), receipt
	follow.Data.Fields["revision"] = "4"
	f.atomic(a.syncEvent, path, request{Ops: append(replace, follow)})
	if got := f.value("SELECT concat(revision,' ',data->>'File'=$3) FROM entries WHERE event=$1 AND id=$2", ledger, receipt, other[1].Data.File); got != "4 t" {
		t.Fatalf("the replaced receipt: %s", got)
	}

	// A receipt stored without a checksum, as clients of the interface may send one, names none.
	if _, err := f.owner.Exec(t.Context(), "UPDATE entries SET data=data #- '{Fields,sha256}' #- '{Fields,size}' WHERE event=$1 AND id=$2", ledger, receipt); err != nil {
		t.Fatal(err)
	}
	f.atomic(a.syncEvent, path, request{Ops: correct(4, func(d *data) { d.Fields = nil })})
	if got := f.value("SELECT concat(revision,' ',data->>'File'=$3) FROM entries WHERE event=$1 AND id=$2", ledger, receipt, other[1].Data.File); got != "5 t" {
		t.Fatalf("the receipt without a checksum: %s", got)
	}
	removal := uuid()
	f.atomic(a.changeEventEntry, "/api/events/entries", map[string]any{"Action": "remove", "Event": ledger, "Target": right, "Revision": 1, "Request": removal, "Reason": "Synthetic mistake",
		"With": []map[string]any{{"Target": receipt, "Revision": 5, "Request": uuid()}}})
	back := f.atomic(a.returnBooking, "/api/events/removed", map[string]string{"Event": ledger, "Removal": removal}).(map[string]string)["ID"]
	if got := f.value("SELECT concat(count(*),' ',bool_and(data->>'File'=$3)) FROM entries WHERE event=$1 AND kind='attachment' AND data->>'Reference'=$2", ledger, back, other[1].Data.File); got != "1 t" {
		t.Fatalf("the earlier receipt came back as %s", got)
	}
}
