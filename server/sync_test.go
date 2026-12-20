package main

import (
	"bytes"
	"encoding/base64"
	"image"
	"image/png"
	"strconv"
	"strings"
	"testing"
)

func amount(n int64) *int64 { return &n }

func TestClosingOpeningBalances(t *testing.T) {
	first := row{Kind: "opening", Data: data{Account: "cash", Amount: amount(100), Date: "2026-07-01", BalanceOrder: 1}}
	second := row{Kind: "opening", Data: data{Account: "cash", Amount: amount(50), Date: "2026-07-02", BalanceOrder: 2}}
	observed := row{Kind: "actual", Data: data{Account: "cash", Amount: amount(150), Date: "2026-07-03", BalanceOrder: 3}}
	rows := []row{{ID: "cash", Kind: "account"}, first, second, observed}
	for _, accounts := range []bool{false, true} {
		if err := checkBalance(rows, accounts, false); err == nil {
			t.Errorf("accepted two openings in one closing scope (account mode %t)", accounts)
		}
	}
	second.Data.Account = "bank"
	observed.Data.Amount = amount(100)
	bankActual := observed
	bankActual.Data.Account, bankActual.Data.Amount = "bank", amount(50)
	if err := checkBalance([]row{rows[0], {ID: "bank", Kind: "account"}, first, second, observed, bankActual}, true, false); err != nil {
		t.Errorf("rejected one opening per account: %v", err)
	}
}

func TestUsedWalletRequiresSettlement(t *testing.T) {
	wallet := row{ID: "tasche", Kind: "wallet"}
	if err := validateSettlement([]row{wallet}); err != nil {
		t.Fatal(err)
	}
	for _, kind := range []string{"supply", "skim", "income", "expense"} {
		movement := row{Kind: kind, Data: data{Wallet: wallet.ID, Amount: amount(500), Method: "Bar"}}
		if err := validateSettlement([]row{wallet, movement}); err == nil {
			t.Errorf("%s ohne Geldtaschenabrechnung freigegeben", kind)
		}
	}
}

func TestAccountReconciliation(t *testing.T) {
	entries := []row{{Kind: "opening", Data: data{Account: "Kassa", Amount: amount(100000)}}, {Kind: "transfer", Data: data{Account: "Kassa", To: "Tasche", Amount: amount(30000)}}, {Kind: "actual", Data: data{Account: "Kassa", Amount: amount(70000)}}, {Kind: "actual", Data: data{Account: "Tasche", Amount: amount(30000)}}}
	for i := range entries {
		entries[i].Data.BalanceOrder = int64(i + 1)
	}
	entries = append(entries, row{ID: "Kassa", Kind: "account"}, row{ID: "Tasche", Kind: "wallet"})
	if err := checkBalance(entries, true, false); err != nil {
		t.Fatal(err)
	}
	if err := checkBalance(entries[:3], true, false); err == nil {
		t.Fatal("unvollständiges Ist freigegeben")
	}
	entries[3].Data.Amount = amount(0)
	if err := checkBalance(entries, true, false); err == nil {
		t.Fatal("Differenz übergangen")
	}
}
func TestInactiveAccountNeedsTracedObservation(t *testing.T) {
	rows := []row{
		{ID: "cash", Kind: "account"}, {ID: "bank", Kind: "account"},
		{Kind: "opening", Data: data{Account: "cash", Amount: amount(100), BalanceOrder: 1}},
		{Kind: "actual", Data: data{Account: "cash", Amount: amount(100), BalanceOrder: 2}},
		{Kind: "actual", Data: data{Account: "bank", Amount: amount(0)}},
	}
	if checkBalance(rows, true, false) == nil {
		t.Fatal("untraced zero observation certified an idle account")
	}
	rows[4].Data.BalanceOrder = 3
	if err := checkBalance(rows, true, false); err != nil {
		t.Fatal(err)
	}
}
func TestZeroVersusUnknown(t *testing.T) {
	v := []row{{Kind: "opening", Data: data{Amount: amount(0), BalanceOrder: 1}}, {Kind: "actual", Data: data{Amount: amount(0), BalanceOrder: 2}}}
	if err := checkBalance(v, false, false); err != nil {
		t.Fatal(err)
	}
	v[1].Data.Amount = nil
	if checkBalance(v, false, false) == nil {
		t.Fatal("fehlende Zählung als Null gewertet")
	}
}
func TestBookingDenominations(t *testing.T) {
	o := op{ID: uuid(), Seq: 1, Target: "collection", Kind: "income", Data: data{Label: "Collection", Date: "2026-12-19", Amount: amount(5250), Method: "Bar",
		Fields: map[string]string{"countMode": "pieces"}, Pieces: map[string]int64{"5000": 1, "200": 1, "50": 1}}}
	if err := validate(o, false); err != nil {
		t.Fatal(err)
	}
	o.Data.Amount = amount(5300)
	if validate(o, false) == nil {
		t.Fatal("denominations that miss the amount were accepted")
	}
	o.Data.Amount = amount(5250)
	o.Kind, o.Data.Account, o.Data.To = "transfer", "Kassa", "Konto"
	if err := validate(o, false); err == nil || err.Error() != "Denominations belong to a cash count or a cash booking." {
		t.Fatal("a transfer kept denominations")
	}
	o.Kind, o.Data.Account, o.Data.To = "income", "", ""
	for method, ok := range map[string]bool{"": true, "Bar": true, "Überweisung": false, "Karte": false} {
		o.Data.Method = method
		if err := validate(o, false); (err == nil) != ok {
			t.Errorf("denominations on an income paid by %q: %v", method, err)
		}
	}
	person := op{ID: uuid(), Target: uuid(), Seq: 1, Kind: "contact", Data: data{Label: "Invented Person", Date: "2026-05-01", Fields: map[string]string{"birth": "1970-01-01"}}}
	for birth, ok := range map[string]bool{"": true, "1970-01-01": true, "1970-13-01": false, "soon": false, "2026-05-02": false} {
		person.Data.Fields["birth"] = birth
		if err := validate(person, false); (err == nil) != ok {
			t.Errorf("date of birth %q: %v", birth, err)
		}
	}
}
func TestEventStartsAtZero(t *testing.T) {
	v := []row{{Kind: "income", Data: data{Amount: amount(500), BalanceOrder: 1}}, {Kind: "actual", Data: data{Amount: amount(500), BalanceOrder: 2}}}
	if checkBalance(v, false, false) == nil {
		t.Fatal("a cashbook closed without an opening balance")
	}
	if err := checkBalance(v, false, true); err != nil {
		t.Fatal(err)
	}
	v[1].Data.Amount = amount(400)
	if checkBalance(v, false, true) == nil {
		t.Fatal("a zero opening hid a difference")
	}
	if checkBalance([]row{{Kind: "wallet", ID: "w"}}, false, true) == nil {
		t.Fatal("an event closed without an observed balance")
	}
	if checkBalance([]row{{Kind: "count", Data: data{Amount: amount(500)}}}, true, true) == nil {
		t.Fatal("an event with account assignment closed without an account to observe")
	}
}
func TestDenominations(t *testing.T) {
	o := op{ID: uuid(), Seq: 1, Target: countKey("count", "Tasche", "Ende"), Kind: "count", Data: data{Label: "Abend", Date: "2026-07-01", Wallet: "Tasche", Phase: "Ende", Amount: amount(5006), Pieces: map[string]int64{"5000": 1, "2": 3}}}
	if err := validate(o, false); err != nil {
		t.Fatal(err)
	}
	o.Data.Pieces["2"] = -2
	if validate(o, false) == nil {
		t.Fatal("negative Stückelung")
	}
}

// A template may print no wording of its own, so its note stays empty in every version.
func TestTemplateVersionNeedsNoReason(t *testing.T) {
	o := op{ID: uuid(), Seq: 1, Base: 1, Target: "template:price_drinks_a4_3up", Kind: "template", Data: data{Label: "Preiskarten", Date: "2026-07-01", Reference: "price_drinks_a4_3up"}}
	if err := validate(o, false); err != nil {
		t.Fatal(err)
	}
	o.Kind, o.Target = "bar", uuid()
	if validate(o, false) == nil {
		t.Fatal("changed bar accepted without a reason")
	}
}

func TestSupplyCashInput(t *testing.T) {
	for _, tc := range []struct {
		name, mode string
		pieces     map[string]int64
		valid      bool
	}{
		{"existing amount", "", nil, true},
		{"manual amount", "amount", nil, true},
		{"counted amount", "pieces", map[string]int64{"1000": 2, "100": 5}, true},
		{"wrong sum", "pieces", map[string]int64{"1000": 1}, false},
		{"unsupported denomination", "pieces", map[string]int64{"2500": 1}, false},
		{"stale pieces", "amount", map[string]int64{"500": 5}, false},
		{"missing pieces", "pieces", nil, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			o := op{ID: uuid(), Seq: 1, Target: uuid(), Kind: "supply", Data: data{
				Label: "Übung", Date: "2026-07-01", Account: "Kassa", To: "Tasche", Wallet: "Tasche",
				Amount: amount(2500), Pieces: tc.pieces, Fields: map[string]string{"countMode": tc.mode},
			}}
			err := validate(o, false)
			if (err == nil) != tc.valid {
				t.Fatalf("validate: %v", err)
			}
		})
	}
}

func TestBalanceNeedsAFreshObservation(t *testing.T) {
	entry := func(kind string, n, order int64) row {
		return row{Kind: kind, Data: data{Date: "2026-06-11", Amount: amount(n), BalanceOrder: order}}
	}
	rows := []row{entry("opening", 100, 1), entry("actual", 100, 2), entry("income", 25, 3), entry("expense", 25, 4)}
	if checkBalance(rows, false, false) == nil {
		t.Fatal("stale equal balance accepted")
	}
	rows[2].Data.Date, rows[3].Data.Date = "2026-06-10", "2026-06-10"
	if checkBalance(rows, false, false) == nil {
		t.Fatal("backdated postings accepted after observation")
	}
	rows[1].Data.BalanceOrder = 5
	if err := checkBalance(rows, false, false); err != nil {
		t.Fatal(err)
	}
	rows[2].Data.Date = "2026-06-10"
	rows[2].Data.BalanceOrder = 0
	if checkBalance(rows, false, false) == nil {
		t.Fatal("unknown order accepted")
	}
}

// Booking details sent past the interface are bounded; the interface's own
// lengths stay far below the bound.
func TestBookingDetailsAreBounded(t *testing.T) {
	o := op{ID: uuid(), Seq: 1, Target: countKey("count", "Tasche", "Ende"), Kind: "count", Data: data{Label: "Abend", Date: "2026-07-01", Wallet: "Tasche", Phase: "Ende", Amount: amount(2), Pieces: map[string]int64{"2": 1}}}
	o.Data.Category = strings.Repeat("x", 8000)
	if err := validate(o, false); err != nil {
		t.Fatal(err)
	}
	o.Data.Category += "x"
	if validate(o, false) == nil {
		t.Fatal("an oversized booking detail was accepted")
	}
}

// The organization logo must read as a PNG, whatever its dimensions.
func TestOrganizationLogoIsAPNG(t *testing.T) {
	var picture bytes.Buffer
	if err := png.Encode(&picture, image.NewGray(image.Rect(0, 0, 4100, 1))); err != nil {
		t.Fatal(err)
	}
	// The header chunk of a valid picture, with its image data cut off.
	end := bytes.Index(picture.Bytes(), []byte("IDAT")) - 4
	headerOnly := append(append([]byte{}, picture.Bytes()[:end]...), 0, 0, 0, 0, 'I', 'E', 'N', 'D', 0xae, 0x42, 0x60, 0x82)
	// A complete, plain picture just over the limit stays a small file.
	var huge bytes.Buffer
	if err := png.Encode(&huge, image.NewGray(image.Rect(0, 0, 4097, 4096))); err != nil {
		t.Fatal(err)
	}
	if huge.Len() > 300000 {
		t.Fatalf("the oversized picture takes %d bytes", huge.Len())
	}
	hugeHeader := huge.Bytes()
	o := op{ID: uuid(), Seq: 1, Target: "organization", Kind: "organization", Data: data{Label: "Feuerwehr", Date: "2026-07-01"}}
	for _, tc := range []struct {
		name  string
		file  []byte
		valid bool
	}{
		{"wide PNG", picture.Bytes(), true},
		{"signature only", []byte("\x89PNG\r\n\x1a\n" + strings.Repeat("\x00", 40)), false},
		{"header without picture", headerOnly, false},
		{"huge claimed size", hugeHeader, false},
	} {
		o.Data.File = base64.StdEncoding.EncodeToString(tc.file)
		if err := validate(o, false); (err == nil) != tc.valid {
			t.Errorf("%s: %v", tc.name, err)
		}
	}
}

// The audit export guards formulas after any leading whitespace.
func TestAuditCSVGuardsUnicodeSpace(t *testing.T) {
	for in, want := range map[string]string{" =1+1": "' =1+1", " -2": "' -2", "Kasse": "Kasse", " Kasse": " Kasse"} {
		if got := csvText(in); got != want {
			t.Errorf("csvText(%q) = %q, want %q", in, got, want)
		}
	}
}

// A plain sign-in name cannot hold a colon, which Basic credentials would
// take as the end of the name.
func TestSignInNameHasNoColon(t *testing.T) {
	// A new name is refused; an existing account keeps its name for access
	// changes and sign-in.
	for name, reserved := range map[string]bool{"kassa": false, "kassa.2027": false, "kassa:2027": true, "anna@example.org": false} {
		if got := reservedLogin(name); got != reserved {
			t.Errorf("reservedLogin(%q) = %t, want %t", name, got, reserved)
		}
	}
	if !validLoginName("kassa:2027") {
		t.Error("an existing account with a colon in its name can no longer be named")
	}
}

// A contact may hold 35 additional fields besides the date of birth and the
// identifier the server keeps, whichever of the two it carries.
func TestContactFieldLimitLeavesOutDonorData(t *testing.T) {
	contact := func(extra int, kept ...string) op {
		fields := map[string]string{}
		for i := range extra {
			fields["f"+strconv.Itoa(i)] = "x"
		}
		for _, k := range kept {
			fields[k] = "1990-01-01"
		}
		return op{ID: uuid(), Seq: 1, Target: uuid(), Kind: "contact", Data: data{Label: "Kontakt", Date: "2026-07-01", Fields: fields}}
	}
	for _, kept := range [][]string{nil, {"birth"}, {"vbpk"}, {"birth", "vbpk"}} {
		if err := validate(contact(35, kept...), false); err != nil {
			t.Errorf("35 fields with %v refused: %v", kept, err)
		}
		if validate(contact(36, kept...), false) == nil {
			t.Errorf("36 fields with %v accepted", kept)
		}
	}
}
