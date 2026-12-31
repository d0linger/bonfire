package main

import (
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
)

// Before a restore an administrator reads what it takes away: what was entered since the archive is missing
// afterwards, what was changed or moved since is as it was, and what was deleted since is there again.
func TestRestoreNamesWhatItTakesAway(t *testing.T) {
	f := newTxFixture(t)
	a, ctx := f.app, t.Context()
	const day, removals = "2367-05-02", "/api/events/entries"
	year := f.atomic(a.years, "/api/years", fiscalYear{Name: "Synthetic way back", Starts: "2367-01-01", Ends: "2367-12-31"}).(fiscalYear)
	ledger := f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", year.ID)
	f.event = ledger
	f.atomic(a.manage, "/api/manage", map[string]any{"Action": "accounts", "Accounts": false})
	fair := f.atomic(a.events, "/api/events", event{Name: "Synthetic way back fair", Starts: day, Ends: day, Year: year.ID}).(event).ID
	spent := func(label string) op {
		return op{ID: uuid(), Target: uuid(), Kind: "expense", Data: data{Label: label, Date: day, Amount: amount(1000), Method: "Bar", Fields: map[string]string{"issuer": "Synthetic shop"}}}
	}
	change := func(space, target, destination string, with ...entryRemoval) string {
		t.Helper()
		request, action := uuid(), "remove"
		if destination != "" {
			action = "move"
		}
		f.atomic(a.changeEventEntry, removals, eventEntryChange{Event: space, Target: target, Request: request, Action: action, Destination: destination, Reason: "Synthetic", Revision: 1, With: with})
		return request
	}
	count := func(phase string, cents int64) op {
		return op{ID: uuid(), Target: countKey("count", "till", phase), Kind: "count", Data: data{Label: phase, Date: day, Amount: amount(cents), Wallet: "till", Phase: phase,
			Fields: map[string]string{"countMode": "amount", "countScope": "wallet"}}}
	}
	corrected := func(o op, cents int64) op {
		o.ID, o.Base, o.Data.Amount, o.Data.Note = uuid(), 1, amount(cents), "Synthetic reason"
		return o
	}
	partner := op{ID: uuid(), Target: uuid(), Kind: "contact", Data: data{Label: "Synthetic partner", Date: day}}
	names := []string{"untouched", "corrected", "deleted", "returned", "moved", "documented", "twice", "giver", "between", "taker", "lender", "borrower"}
	booked := map[string]op{}
	ops := []op{partner}
	for _, name := range names {
		booked[name] = spent(name)
		ops = append(ops, booked[name])
	}
	paper, sent := receiptOps(booked["deleted"].Target, day, "a deleted booking's")
	_, lent := receiptOps(booked["giver"].Target, day, "one of another booking")
	loan, borrowed := receiptOps(booked["lender"].Target, day, "one that goes with another booking")
	f.mustBook(ledger, slices.Concat(ops, sent, lent, borrowed)...)
	f.mustBook(fair, op{ID: uuid(), Target: "till", Kind: "wallet", Data: data{Label: "Synthetic till", Date: day}}, count("Anfang", 5000))

	read := func(fn func(tx pgx.Tx) error) {
		t.Helper()
		if err := pgx.BeginTxFunc(ctx, a.db, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly}, fn); err != nil {
			t.Fatal(err)
		}
	}
	var archive []chainEnd
	read(func(tx pgx.Tx) error {
		saved, err := booksOf(ctx, tx)
		if err == nil {
			archive = saved.Chains
		}
		return err
	})
	losses := func(chains []chainEnd) (found *restoreLosses) {
		t.Helper()
		read(func(tx pgx.Tx) (err error) {
			found, err = lossesSince(ctx, tx, chains)
			return err
		})
		return found
	}
	told := func(found *restoreLosses) string {
		lines := []string{}
		for _, e := range found.Entries {
			lines = append(lines, fmt.Sprintf("%s: %s %d", e.State, e.Data.Label, *e.Data.Amount)+strings.Repeat(" +receipt", e.Receipts)+map[bool]string{false: " at the fair"}[e.General])
		}
		slices.Sort(lines)
		return strings.Join(lines, "\n")
	}
	if got := losses(archive); !got.Known || got.Entered || len(got.Entries)+len(got.Receipts) != 0 {
		t.Fatalf("right after the archive: %+v", got)
	}

	// A contact alone is something entered, and no booking.
	f.mustBook(ledger, op{ID: uuid(), Target: uuid(), Kind: "contact", Data: data{Label: "Synthetic newcomer", Date: day}})
	if got := losses(archive); !got.Known || !got.Entered || len(got.Entries)+len(got.Receipts) != 0 {
		t.Fatalf("after a contact: %+v", got)
	}

	fresh, brief := spent("fresh"), spent("brief")
	fresh.Data.Contact = partner.Target
	_, freshPaper := receiptOps(fresh.Target, day, "a new booking's")
	_, latePaper := receiptOps(booked["documented"].Target, day, "a late one")
	f.mustBook(ledger, append(append([]op{fresh, brief}, freshPaper...), latePaper...)...)
	change(ledger, brief.Target, "")
	f.mustBook(ledger, corrected(booked["corrected"], 1234))
	change(ledger, booked["deleted"].Target, "", entryRemoval{Target: paper, Revision: 1, Request: uuid()})
	bring := func(removal string) string {
		t.Helper()
		return f.atomic(a.returnBooking, "/api/events/removed", map[string]string{"Event": ledger, "Removal": removal}).(map[string]string)["ID"]
	}
	bring(change(ledger, booked["returned"].Target, ""))
	change(ledger, booked["moved"].Target, fair)
	// Brought back and deleted once more, it is gone all the same.
	change(ledger, bring(change(ledger, booked["twice"].Target, "")), "")
	// A receipt given to another booking is no longer at the one it had.
	for i, name := range []string{"between", "taker"} {
		lent[0].ID, lent[0].Base, lent[0].Data.Reference, lent[0].Data.Note = uuid(), int64(i+1), booked[name].Target, "Synthetic reason"
		f.mustBook(ledger, lent[0])
	}
	// One that went with the other booking comes back to the one it had, and not to that one.
	borrowed[0].ID, borrowed[0].Base, borrowed[0].Data.Reference, borrowed[0].Data.Note = uuid(), 1, booked["borrower"].Target, "Synthetic reason"
	f.mustBook(ledger, borrowed[0])
	change(ledger, booked["borrower"].Target, "", entryRemoval{Target: loan, Revision: 2, Request: uuid()})
	// A count has the same ID when it is made again.
	f.mustBook(fair, corrected(count("Anfang", 5000), 5100), count("Ende", 7000))
	waiting := map[string]any{"ID": uuid(), "Name": "till.jpg", "File": append([]byte{0xff, 0xd8, 0xff}, "waits"...), "Preview": []byte{0xff, 0xd8, 0xff}}
	f.atomic(a.addWaitingReceipt, "/api/waiting-receipts", waiting)
	const want = `back: borrower 1000
back: deleted 1000 +receipt
back: twice 1000
changed: Anfang 5100 at the fair
changed: corrected 1234
changed: documented 1000 +receipt
changed: giver 1000
changed: lender 1000
changed: moved 1000 at the fair
changed: returned 1000
changed: taker 1000 +receipt
missing: Ende 7000 at the fair
missing: fresh 1000 +receipt`
	found := losses(archive)
	if got := told(found); got != want || !found.Known || !found.Entered {
		t.Errorf("the list reads\n%s\nand not\n%s", got, want)
	}
	if len(found.Receipts) != 1 || found.Receipts[0].ID != waiting["ID"] || found.Receipts[0].Preview != nil {
		t.Errorf("the waiting receipts: %+v", found.Receipts)
	}
	for _, e := range found.Entries {
		if e.ID == fresh.Target && (e.Names["Contact"] != partner.Data.Label || e.Kind != "expense" || e.Workspace == "") || e.Kind == "count" && e.Names["Wallet"] != "Synthetic till" {
			t.Errorf("what a line names: %+v", e)
		}
	}

	// The log of other books says nothing about these.
	foreign := slices.Clone(archive)
	foreign[1].Digest = strings.Repeat("0", 64)
	for label, chains := range map[string][]chainEnd{"other books": foreign, "an archive without its ends": nil} {
		if got := losses(chains); got.Known || got.Entered || len(got.Entries)+len(got.Receipts) != 0 {
			t.Errorf("%s: %+v", label, got)
		}
	}
	// The tests share one database, and another one counts what waits in it.
	f.atomic(a.changeWaitingReceipt, "/api/waiting-receipts/change", map[string]any{"ID": waiting["ID"], "Remove": true})

	// The page asks for the archive it shows; the backup worker says which one was tested last.
	const path = "/api/admin/backup/lost?hash="
	t.Setenv("BONFIRE_BACKUP_SOCKET", filepath.Join(t.TempDir(), "unavailable.sock"))
	backupTransport.CloseIdleConnections()
	f.refused(503, "unreachable", a.backupLosses, path+"tested", nil)
	sock := filepath.Join(t.TempDir(), "worker.sock")
	listener, err := net.Listen("unix", sock)
	if err != nil {
		t.Fatal(err)
	}
	receipt := &backupReceipt{Target: "local", Name: "tested.dump.enc", Hash: "tested", At: time.Now(), Chains: archive}
	worker := &http.Server{ReadHeaderTimeout: time.Second, Handler: http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{"receipt": receipt})
	})}
	go func() { _ = worker.Serve(listener) }()
	t.Cleanup(func() {
		_ = worker.Close()
		backupTransport.CloseIdleConnections()
	})
	t.Setenv("BONFIRE_BACKUP_SOCKET", sock)
	out, err := f.request(ctx, a.backupLosses, path+"tested", nil)
	if err != nil || told(out.(*restoreLosses)) != want {
		t.Fatalf("an administrator reads %+v, %v", out, err)
	}
	f.refused(409, "Test this one again", a.backupLosses, path+"another", nil)
	const other = "write-2367@example.invalid"
	f.atomic(a.editAdminUser, "/api/admin/users/edit", changeAccount{Action: "create", Login: other, Label: "Synthetic bookkeeper", Role: roleWrite, Password: secret(), CurrentPassword: os.Getenv("BONFIRE_ADMIN_PASSWORD"), Reason: "Synthetic account"})
	f.cookie = secret()
	f.value("INSERT INTO sessions(token,username,expires) VALUES($1,$2,now()+interval '1 hour') RETURNING username", hash(f.cookie), other)
	f.refused(403, "You do not have access", a.backupLosses, path+"tested", nil)
}
