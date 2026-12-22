package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"golang.org/x/crypto/bcrypt"
)

// A fiscal year that directly follows another keeps its general cashbook the same way, and one
// carry gives the cashbook and its documented accounts their opening balances. Synthetic data;
// no other test uses the years 2869 to 2874, so no other year comes directly before or after.
func TestNewYearKeepsTheCashbook(t *testing.T) {
	f := newTxFixture(t)
	const closeYear = "Geschäftsjahr abschließen"
	call := func(fn endpoint, path string, body any) any {
		t.Helper()
		out, err := f.request(t.Context(), fn, path, body)
		if err != nil {
			t.Fatal(err)
		}
		return out
	}
	account := func(body map[string]any) any { return call(f.app.fireAccounts, "/api/fire-accounts", body) }
	ledger := func(year fiscalYear) string {
		return f.value("SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger", year.ID)
	}
	links := func(event string) string {
		return f.value(`SELECT coalesce(string_agg(a.name||'='||(j.data->>'Label')||'@'||(j.data->>'Date'),',' ORDER BY a.name),'')
			FROM fire_account_links l JOIN fire_accounts a ON a.id=l.account JOIN entries j ON (j.event,j.id)=(l.event,l.local_id) WHERE l.event=$1`, event)
	}

	first := call(f.app.years, "/api/years", fiscalYear{Name: "Kept cashbook 2871", Starts: "2871-01-01", Ends: "2871-12-31"}).(fiscalYear)
	f.event = ledger(first)
	if got := f.value("SELECT accounts::text FROM events WHERE id=$1", f.event); got != "false" {
		t.Fatalf("a year without a predecessor starts with account assignment: %s", got)
	}
	if got := links(f.event); got != "" {
		t.Fatalf("a year without a predecessor took over accounts: %s", got)
	}
	savings := account(map[string]any{"Action": "create", "Name": "Synthetic savings 2871"}).(string)
	till := account(map[string]any{"Action": "create", "Name": "Synthetic till 2871"}).(string)
	retired := account(map[string]any{"Action": "create", "Name": "Synthetic retired 2871"}).(string)
	for _, id := range []string{savings, till, retired} {
		account(map[string]any{"Action": "link", "ID": id, "Event": f.event})
	}
	post := func(kind, day string, cents int64) op {
		return op{ID: uuid(), Target: uuid(), Kind: kind, Data: data{Label: kind, Date: day, Amount: amount(cents)}}
	}
	call(f.app.syncEvent, "/api/online?event="+f.event, request{Ops: []op{post("opening", "2871-01-01", 10000), post("income", "2871-06-01", 300), post("actual", "2871-12-31", 10300)}})
	count := func(year fiscalYear, id string, revision int, values map[string]any) {
		t.Helper()
		body := map[string]any{"Action": "count", "Year": year.ID, "ID": id, "Revision": revision}
		for k, v := range values {
			body[k] = v
		}
		account(body)
	}
	count(first, savings, 0, map[string]any{"Opening": 6000, "Actual": 6100})
	count(first, till, 0, map[string]any{"Opening": 4000, "Actual": 4200})
	count(first, retired, 0, map[string]any{"Opening": 0, "Actual": 0})
	call(f.app.syncEvent, "/api/online?event="+f.event, request{Action: closeYear})
	account(map[string]any{"Action": "edit", "ID": retired, "Name": "Synthetic retired 2871", "Active": false, "Revision": 1})

	// The next year keeps total mode and the active accounts, each on a local account of its own.
	second := f.atomic(f.app.years, "/api/years", fiscalYear{Name: "Kept cashbook 2872", Starts: "2872-01-01", Ends: "2872-12-31"}).(fiscalYear)
	f.event = ledger(second)
	if got := f.value("SELECT accounts::text FROM events WHERE id=$1", f.event); got != "false" {
		t.Fatalf("the following year changed the cashbook's mode: %s", got)
	}
	const kept = "Synthetic savings 2871=Synthetic savings 2871@2872-01-01,Synthetic till 2871=Synthetic till 2871@2872-01-01"
	if got := links(f.event); got != kept {
		t.Fatalf("accounts taken over: got %s, want %s", got, kept)
	}
	if got := f.value("SELECT count(*)::text FROM audit WHERE event=$1 AND action='Feuerwehrkonto zugeordnet'", f.event); got != "2" {
		t.Fatalf("audited account assignments: %s", got)
	}

	// One carry: the cashbook's total and the documented accounts' openings. An opening recorded by
	// hand stays as it is, and so does an observed balance recorded before the carry.
	count(second, till, 0, map[string]any{"Opening": 4150})
	count(second, savings, 0, map[string]any{"Actual": 6250})
	lines := call(f.app.manage, "/api/manage", map[string]string{"Action": "year-carry"}).([]yearCarryLine)
	if len(lines) != 1 || lines[0].Amount != 10300 {
		t.Fatalf("prior-year closing: %+v", lines)
	}
	// The dialog lists only savings: till has an opening. A carry that would fill another set
	// than the one listed writes nothing and asks for a fresh look.
	carry := func(listed ...string) map[string]any {
		return map[string]any{"Action": "year-carry", "Target": lines[0].Source, "Stamp": lines[0].Stamp, "Documented": listed}
	}
	for _, listed := range [][]string{nil, {savings, till}, {till}} {
		_, err := f.request(t.Context(), f.app.manage, "/api/manage", carry(listed...))
		if err == nil || err.Error() != "The documented accounts have changed. Open the carry again and review them." {
			t.Fatalf("a carry listing %v: %v", listed, err)
		}
	}
	if got := f.value("SELECT count(*)::text FROM entries WHERE event=$1 AND kind='opening'", f.event); got != "0" {
		t.Fatalf("a refused carry wrote openings: %s", got)
	}
	f.atomic(f.app.manage, "/api/manage", carry(savings))
	if got := f.value("SELECT string_agg(data->>'Amount',',') FROM entries WHERE event=$1 AND kind='opening'", f.event); got != "10300" {
		t.Fatalf("cashbook opening: %s", got)
	}
	counts := func() string {
		return f.value(`SELECT string_agg(a.name||'='||c.opening||'/'||(c.opening_source_year IS NOT DISTINCT FROM $2::uuid)||'/'||c.revision,',' ORDER BY a.name)
			FROM fire_year_counts c JOIN fire_accounts a ON a.id=c.account WHERE c.year=$1`, second.ID, first.ID)
	}
	const carried = "Synthetic savings 2871=6100/true/2,Synthetic till 2871=4150/false/1"
	if got := counts(); got != carried {
		t.Fatalf("account openings: got %s, want %s", got, carried)
	}
	if got := f.value("SELECT actual::text FROM fire_year_counts WHERE year=$1 AND account=$2", second.ID, savings); got != "6250" {
		t.Fatalf("the carry replaced the observed balance: %s", got)
	}
	if got := f.value("SELECT string_agg(subject,',') FROM audit WHERE event=$1 AND action='Jahreskontenstand erfasst' AND subject LIKE $2", f.event, savings+" · Anfang 6100 Cent%"); got != savings+" · Anfang 6100 Cent · Ist 6250 Cent" {
		t.Fatalf("audited carry: %s", got)
	}
	// Carrying again changes nothing, as a repeated request does.
	call(f.app.manage, "/api/manage", carry(savings))
	if got := counts(); got != carried {
		t.Fatalf("a repeated carry changed the account openings: %s", got)
	}
	// One account's own carry keeps a recorded observed balance too, and its audit line names it.
	count(second, till, 1, map[string]any{"Opening": 4150, "Actual": 4300})
	// A balance the dialog no longer shows correctly is not taken over.
	if _, err := f.request(t.Context(), f.app.fireAccounts, "/api/fire-accounts", map[string]any{"Action": "carry", "Year": second.ID, "ID": till, "Revision": 2, "Opening": 4100}); err == nil || err.Error() != "The prior-year closing balance has changed. Open the account reconciliation again and review it." {
		t.Fatalf("a balance other than the one shown was taken over: %v", err)
	}
	account(map[string]any{"Action": "carry", "Year": second.ID, "ID": till, "Revision": 2, "Opening": 4200})
	if got := f.value("SELECT opening||'/'||actual FROM fire_year_counts WHERE year=$1 AND account=$2", second.ID, till); got != "4200/4300" {
		t.Fatalf("an account's own carry: %s", got)
	}
	if got := f.value("SELECT count(*)::text FROM audit WHERE event=$1 AND action='Jahreskontenstand erfasst' AND subject=$2", f.event, till+" · Anfang 4200 Cent · Ist 4300 Cent"); got != "1" {
		t.Fatalf("audited account carry: %s", got)
	}

	// An opening keeps its source with its amount, until it is unlinked or another one is recorded.
	source := func() string {
		return f.value("SELECT coalesce(opening_source_year::text,'') FROM fire_year_counts WHERE year=$1 AND account=$2", second.ID, till)
	}
	count(second, till, 3, map[string]any{"Opening": 4200, "Actual": 4300})
	if got := source(); got != first.ID {
		t.Fatalf("source of an unchanged opening: %q", got)
	}
	count(second, till, 4, map[string]any{"Opening": 4200, "Actual": 4300, "Unlink": true})
	if got := source(); got != "" {
		t.Fatalf("source of an unlinked opening: %q", got)
	}

	// Account assignment is kept as well, also when a Basic caller creates the year.
	call(f.app.manage, "/api/manage", map[string]any{"Action": "accounts", "Accounts": true})
	raw, err := json.Marshal(fiscalYear{Name: "Kept cashbook 2873", Starts: "2873-01-01", Ends: "2873-06-30"})
	if err != nil {
		t.Fatal(err)
	}
	// A synthetic bookkeeping account of its own: earlier tests change the administrator's password.
	keeper, password := uuid(), secret()
	digest, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.MinCost)
	if err != nil {
		t.Fatal(err)
	}
	f.value("INSERT INTO users(name,login_alias,password,role) VALUES($1,$2,$3,'Write') RETURNING name", keeper, keeper+"@example.invalid", string(digest))
	r := httptest.NewRequestWithContext(t.Context(), http.MethodPost, "/api/years", bytes.NewReader(raw))
	// An address of its own keeps the wrong passwords other tests send from limiting this sign-in.
	r.RemoteAddr = "198.51.100.87:4000"
	r.SetBasicAuth(keeper+"@example.invalid", password)
	out, err := f.app.years(t.Context(), httptest.NewRecorder(), r)
	if err != nil {
		t.Fatal(err)
	}
	third := ledger(out.(fiscalYear))
	if got := f.value("SELECT accounts::text FROM events WHERE id=$1", third); got != "true" {
		t.Fatalf("the following year dropped account assignment: %s", got)
	}
	if got := links(third); got != "Synthetic savings 2871=Synthetic savings 2871@2873-01-01,Synthetic till 2871=Synthetic till 2871@2873-01-01" {
		t.Fatalf("accounts taken over by a Basic caller: %s", got)
	}
	if got := f.value("SELECT count(*)::text FROM devices WHERE event=$1 AND username=$2 AND online_actor", third, keeper); got != "1" {
		t.Fatalf("online devices of the creator: %s", got)
	}
}
