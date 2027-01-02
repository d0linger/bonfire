package main

import (
	"bytes"
	"context"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"image/png"
	"maps"
	"net/http"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode"
	"unicode/utf16"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
)

type data struct {
	FileAvailable                                                                                                                            bool              `json:",omitempty"`
	ImportNote                                                                                                                               *string           `json:",omitempty"`
	BalanceOrder                                                                                                                             int64             `json:",string,omitempty"`
	PostingOrder                                                                                                                             int64             `json:",string,omitempty"`
	Retired                                                                                                                                  bool              `json:",omitempty"`
	Lines                                                                                                                                    []position        `json:",omitempty"`
	Allocations                                                                                                                              map[string]int64  `json:",omitempty"`
	Fields                                                                                                                                   map[string]string `json:",omitempty"`
	Label, Date, Bar, Wallet, Account, To, Contact, Method, Category, Reference, Note, Phase, Address, Unit, Variant, Status, Filename, File string
	Amount                                                                                                                                   *int64
	Pieces                                                                                                                                   map[string]int64
	Number                                                                                                                                   int64
	PDF, DOCX                                                                                                                                string
}
type op struct {
	yearCarry        bool
	LocalTime        string `json:",omitempty"`
	ID, Target, Kind string
	Seq, Base        int64
	Data             data
	// The file is the waiting receipt of the same ID (waiting_receipts.go).
	Waiting bool `json:",omitempty"`
}
type row struct {
	ID, Kind, Device string
	Revision         int64
	Data             data
}
type clash struct {
	ID, Target, Kind string
	Data             data
	Base             int64
}
type request struct {
	Prints                                                []printLog
	Ops                                                   []op
	CheckOperation                                        string
	Resolve, Choice, Reason, Action, Account, Destination string
	Last                                                  int64
	ReceiptOnly                                           bool
	ClosingPreview                                        bool
	EvidenceSnapshot                                      bool
	ReceiptsApart                                         bool // the page asks for each receipt of the snapshot by its revision
	ClosingNote                                           string
	Bank                                                  *bankComparison // what the line of a bank statement stands for that one of Ops was entered for
}

var key = regexp.MustCompile("^[a-zA-Z0-9_.:-]{1,160}$")
var idPattern = regexp.MustCompile("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
var kinds = strings.Fields("bill income expense refund deposit deposit-return transfer outlay reimbursement card fee payout cashback donation sponsorship payment presale price contact bar wallet shift count plan supply skim return opening actual period template attachment attachment-file original dispatch organization handover import-source account paper reserve source-question donor-link")
var money = strings.Fields("bill income expense refund deposit deposit-return transfer outlay reimbursement card fee payout cashback donation sponsorship payment presale price supply skim return opening actual")

// The bookings whose cash may be entered by denominations.
var pieceKinds = strings.Fields("income expense donation payment refund deposit deposit-return presale")
var denoms = map[string]int64{"20000": 20000, "10000": 10000, "5000": 5000, "2000": 2000, "1000": 1000, "500": 500, "200": 200, "100": 100, "50": 50, "20": 20, "10": 10, "5": 5, "2": 2, "1": 1}

func checkCashAmount(v data) error {
	if v.Amount == nil || *v.Amount < 0 || *v.Amount > 999999999999 {
		return failField("Amount", "amount_invalid", "Enter a valid amount in cents.")
	}
	if v.Pieces == nil {
		return nil
	}
	var total int64
	for k, n := range v.Pieces {
		c, ok := denoms[k]
		if !ok || n < 0 || n > 1000000 {
			return fail("Invalid denominations.")
		}
		total += c * n
	}
	if *v.Amount != total {
		return fail("The count total is incorrect.")
	}
	return nil
}

// chars counts a text's characters, as the browser limits them.
func chars(s string) int { return utf8.RuneCountInString(s) }

// short tells whether a text has fewer than least characters besides the space
// around it. It counts them as the browser does, in UTF-16: a device's entry
// the browser let through must not be refused here, where it would hold up the
// others waiting in its outbox.
func short(s string, least int) bool {
	return len(utf16.Encode([]rune(trimmed(s)))) < least
}

// trimmed is a text without the space around it, as the browser sees it. Every
// reason goes through it, so that what is checked is what is kept.
func trimmed(s string) string { return strings.TrimFunc(s, browserSpace) }

// browserSpace tells what the browser's trim takes off a text. Go's own also
// takes the next-line character, and keeps a byte order mark.
func browserSpace(r rune) bool { return r == '\uFEFF' || r != '\u0085' && unicode.IsSpace(r) }

// dropPieces removes the notes and coins counted for an amount the server now
// changes, as they no longer add up to it.
func (v *data) dropPieces() {
	v.Pieces = nil
	if _, ok := v.Fields["countMode"]; ok {
		v.Fields = maps.Clone(v.Fields)
		delete(v.Fields, "countMode")
	}
}
func validate(o op, accounts bool) error {
	if o.Data.FileAvailable {
		return fail("File availability is set by the server.")
	}
	v := o.Data
	if strings.HasPrefix(o.Target, "wallet-link:") {
		return fail("Use the wallet settlement action to assign a receipt.")
	}
	if v.ImportNote != nil && (!strings.HasPrefix(o.Target, "import:") || o.Base == 0 || len(*v.ImportNote) > 32768) {
		return fail("The original import note is set by the server.")
	}
	if o.Kind == "source-question" && (v.Amount != nil || !slices.Contains([]string{"Open", "Resolved"}, v.Status) ||
		strings.TrimSpace(v.Reference) == "" || (v.Status == "Resolved" && short(v.Note, 3))) {
		return fail("Identify the source and record a decision when resolving a question.")
	}
	if (v.PDF != "" || v.DOCX != "") && o.Kind != "original" {
		return fail("PDF and DOCX fields are reserved for original documents.")
	}
	if v.File != "" && !slices.Contains([]string{"attachment", "attachment-file", "import-source", "organization", "template"}, o.Kind) {
		return fail("This transaction type does not accept a file.")
	}
	if o.Kind == "template" {
		if err := checkTemplateAttachment(v); err != nil {
			return err
		}
	}
	if o.Kind != "original" && len(v.Note) > 32768 || len(v.Address) > 4096 {
		return fail("The note or address is too long.")
	}
	// The interface keeps these short (500 characters at most); the bound only
	// stops oversized values sent past it.
	for _, s := range []string{v.Bar, v.Wallet, v.Account, v.To, v.Contact, v.Method, v.Category, v.Reference, v.Phase, v.Unit, v.Variant, v.Status} {
		if len(s) > 8000 {
			return fail("A booking detail is too long.")
		}
	}
	if o.Base == 0 && slices.Contains([]string{"card", "cashback", "fee", "payout"}, o.Kind) &&
		strings.TrimSpace(v.Fields["provider"]) == "" {
		return fail("Select a card provider or settlement group.")
	}
	if v.Retired && (o.Base == 0 || o.Kind != "contact" && (o.Kind != "price" || v.Status == "Freigegeben")) {
		return fail("Only an existing contact or draft price can be archived.")
	}
	if len(v.Lines) > 0 {
		amount, err := amountPositions(v.Lines)
		if err != nil {
			return err
		}
		if o.Kind != "sponsorship" || v.Amount == nil || amount != *v.Amount {
			return fail("The line item total is incorrect.")
		}
	}
	if len(v.Allocations) > 100 || len(v.Allocations) > 0 && o.Kind != "reimbursement" {
		return fail("Invalid reimbursement allocation.")
	}
	// The date of birth and the identifier the server keeps on a contact do
	// not count: an account without donor access neither sees nor sends them.
	extra := len(v.Fields)
	if o.Kind == "contact" {
		for _, kept := range []string{"birth", "vbpk"} {
			if _, ok := v.Fields[kept]; ok {
				extra--
			}
		}
	}
	if extra > 35 {
		return fail("Too many additional fields.")
	}
	for k, value := range v.Fields {
		if !key.MatchString(k) || len(value) > 8000 {
			return fail("Invalid additional field.")
		}
	}
	if o.Kind == "donation" && len(strings.TrimSpace(v.Fields["reporting"])) > 100 {
		return fail("Reporting period exceeds 100 bytes.")
	}
	if o.Kind == "price" && v.Status != "" && v.Status != "Entwurf" && v.Status != "Freigegeben" {
		return fail("Invalid price status.")
	}
	if o.Kind == "price" {
		if err := validatePrice(v); err != nil {
			return err
		}
	}
	if slices.Contains([]string{"supply", "skim", "return", "cashback"}, o.Kind) && v.Wallet == "" {
		return failField("Wallet", "wallet_missing", "Select a wallet.")
	}
	// A receivable's due date is a date, as lists sort and show it.
	// A date of birth, when given, is a date. One after the donations is kept:
	// the reports and merges leave those donations out (contact_merge.go).
	if o.Kind == "contact" && v.Fields["birth"] != "" && !date(v.Fields["birth"]) {
		return failField("field_birth", "birth_invalid", "Check the date of birth.")
	}
	if o.Kind == "sponsorship" && v.Fields["due"] != "" && !date(v.Fields["due"]) {
		return failField("field_due", "due_invalid", "Check the due date.")
	}
	// An incoming invoice to pay: an amount owed, due by a date, which an
	// expense that names it in its field "bill" pays.
	if o.Kind == "bill" && (v.Amount == nil || *v.Amount <= 0 || v.Fields["due"] != "" && !date(v.Fields["due"])) {
		return fail("Enter the invoice amount and, if it has one, a valid due date.")
	}
	if v.Fields["bill"] != "" && o.Kind != "expense" {
		return fail("Only an expense pays an incoming invoice.")
	}
	// The account a payment goes to: a contact's, that of one invoice, and the
	// one an expense was paid to.
	if iban := v.Fields["iban"]; iban != "" && slices.Contains([]string{"contact", "bill", "expense"}, o.Kind) && !possibleIBAN(iban) {
		return failField("field_iban", "iban_invalid", "This IBAN is not valid. Check its characters.")
	}
	if o.Kind == "sponsorship" && !slices.Contains([]string{"", "Offen", "Zugesagt", "Zurückgezogen"}, v.Fields["pledge"]) {
		return fail("Invalid pledge status.")
	}
	if o.Kind == "dispatch" && (!strings.HasPrefix(v.Reference, "original:") || o.Target != "dispatch:"+v.Reference ||
		!slices.Contains([]string{"Extern übergeben", "Extern versandt", "Vermerk aufgehoben"}, v.Status) || (v.Status == "Vermerk aufgehoben" && o.Base == 0) || short(v.Note, 3)) {
		return fail("Select the original document and enter the handover status and evidence.")
	}
	// How it was sent goes with the status, which older pages read alone.
	if way := v.Fields["way"]; o.Kind == "dispatch" && way != "" && map[string]string{"email": "Extern versandt", "post": "Extern versandt", "hand": "Extern übergeben"}[way] != v.Status {
		return failField("way", "way_invalid", "Select how the document was sent.")
	}
	if o.Kind == "organization" && o.Target != "organization" {
		return fail("Invalid organization profile.")
	}
	if !key.MatchString(o.Target) || !idPattern.MatchString(o.ID) || o.Seq < 1 || o.Base < 0 || !slices.Contains(kinds, o.Kind) || short(v.Label, 1) || chars(v.Label) > 200 || !date(v.Date) {
		return fail("Invalid transaction type, description, date or ID.")
	}
	if slices.Contains(money, o.Kind) && (v.Amount == nil || *v.Amount < 0 || *v.Amount > 999999999999) {
		return failField("Amount", "amount_invalid", "Enter a valid amount in cents.")
	}
	// A template's note is the wording it prints, which may be empty, so a new
	// version of a template is not asked for a reason there.
	if o.Base > 0 && o.Kind != "template" && short(v.Note, 3) && !((o.Kind == "price" || o.Kind == "contact") && !short(v.Fields["lifecycleReason"], 3)) {
		return failField("Note", "reason_missing", "Give a reason for the change.")
	}
	if accounts && slices.Contains(strings.Fields("income expense refund deposit deposit-return reimbursement fee card payout donation payment presale"), o.Kind) && v.Account == "" {
		return failField("Account", "account_missing", "Select an account for this entry.")
	}
	if slices.Contains([]string{"transfer", "payout", "skim", "supply", "return", "cashback"}, o.Kind) {
		// An empty side is named, so the message says which field to fill in.
		switch {
		case v.Account == "":
			return failField("Account", "source_missing", "Select the source account.")
		case v.To == "":
			return failField("To", "destination_missing", "Select the destination account.")
		case v.To == v.Account:
			return failField("To", "same_accounts", "Select different source and destination accounts.")
		}
	}
	if (o.Kind == "supply" && v.To != v.Wallet) || ((o.Kind == "skim" || o.Kind == "return") && v.Account != v.Wallet) {
		return fail("The cash movement must use the selected wallet as its cash endpoint.")
	}
	if o.Kind == "supply" {
		mode := v.Fields["countMode"]
		if !slices.Contains([]string{"", "amount", "pieces"}, mode) || (mode == "pieces") != (v.Pieces != nil) {
			return fail("Check the top-up amount and denominations.")
		}
		if err := checkCashAmount(v); err != nil {
			return err
		}
	}
	// A cash booking may keep the notes and coins it was counted in; they
	// must add up to its amount.
	if v.Pieces != nil && !slices.Contains([]string{"count", "plan", "reserve", "supply"}, o.Kind) {
		if !slices.Contains(pieceKinds, o.Kind) || v.Fields["countMode"] != "pieces" || v.Method != "" && v.Method != "Bar" {
			return fail("Denominations belong to a cash count or a cash booking.")
		}
		if err := checkCashAmount(v); err != nil {
			return err
		}
	}
	if o.Kind == "count" || o.Kind == "plan" || o.Kind == "reserve" {
		if o.Kind == "reserve" && (o.Target != "coinreserve" || v.Wallet != "" || v.Bar != "") {
			return fail("Record the change reserve centrally.")
		}
		pooled := o.Kind == "count" && v.Fields["countScope"] == "all"
		manual := o.Kind == "count" && v.Fields["countMode"] == "amount"
		if o.Kind == "count" && (!slices.Contains([]string{"", "wallet", "all"}, v.Fields["countScope"]) ||
			!slices.Contains([]string{"", "amount", "pieces"}, v.Fields["countMode"])) {
			return fail("Invalid count scope or amount entry.")
		}
		if pooled && (v.Wallet != "" || v.Bar != "" || v.Phase == "Zwischenstand") {
			return fail("A combined wallet count applies to the entire event.")
		}
		if o.Kind != "reserve" && ((!pooled && v.Wallet == "") || !slices.Contains([]string{"Anfang", "Zwischenstand", "Ende"}, v.Phase)) || (v.Pieces == nil) != manual {
			return fail("Select a wallet and counting phase, then enter the denominations.")
		}
		if err := checkCashAmount(v); err != nil {
			return err
		}
		phase := v.Phase
		if observation := v.Fields["observation"]; observation != "" {
			if o.Kind != "count" || phase != "Zwischenstand" || !idPattern.MatchString(observation) {
				return fail("Invalid interim observation.")
			}
			phase += "|" + observation
		}
		if o.Kind != "reserve" && o.Target != countKey(o.Kind, v.Wallet, phase) {
			return fail("Invalid count ID.")
		}
	}
	if o.Kind == "period" && (!date(v.To) || v.To < v.Date) {
		return failField("To", "period_end_invalid", "Check the period end date.")
	}
	if o.Kind == "original" && (v.Reference == "" || v.Number <= 0 || o.Base != 0 || o.Target != "original:"+archiveKey(v)) {
		return fail("Invalid original document reference or number.")
	}
	if o.Kind == "import-source" {
		b, err := base64.StdEncoding.DecodeString(v.File)
		if err != nil || len(b) == 0 || len(b) > 4<<20 || fmt.Sprintf("%x", hash(string(b))) != v.Reference || o.Target != "source:"+v.Reference || o.Base != 0 || !slices.Contains([]string{"Journal", "D1", "Bank"}, v.Status) {
			return fail("Invalid import source or provenance.")
		}
	}
	if o.Kind == "organization" && v.File != "" {
		b, err := base64.StdEncoding.DecodeString(v.File)
		// The logo must decode as a PNG, as the letters draw it. A header that
		// claims more than 16 megapixels is refused before decoding, so a small
		// file cannot claim a huge picture.
		config, pngErr := png.DecodeConfig(bytes.NewReader(b))
		if pngErr == nil && config.Width*config.Height <= 16<<20 {
			_, pngErr = png.Decode(bytes.NewReader(b))
		} else if pngErr == nil {
			pngErr = errors.New("too many pixels")
		}
		if err != nil || len(b) > 300000 || !bytes.HasPrefix(b, []byte{137, 80, 78, 71, 13, 10, 26, 10}) || pngErr != nil {
			return fail("Invalid organization logo.")
		}
	}
	if o.Kind == "attachment" || o.Kind == "attachment-file" {
		return attachmentValid(o)
	}
	return nil
}
func countKey(kind, wallet, phase string) string {
	return fmt.Sprintf("%s:%x", kind, hash(wallet + "|" + phase)[:16])
}

type batchDonorsKey struct{}

// withBatchDonors notes the contacts the donations of a batch name: a new
// donor's date of birth comes only with a donation.
func withBatchDonors(ctx context.Context, ops []op) context.Context {
	donors := map[string]bool{}
	for _, o := range ops {
		if o.Kind == "donation" && o.Data.Contact != "" {
			donors[o.Data.Contact] = true
		}
	}
	return context.WithValue(ctx, batchDonorsKey{}, donors)
}

func batchDonor(ctx context.Context, contact string) bool {
	donors, _ := ctx.Value(batchDonorsKey{}).(map[string]bool)
	return donors[contact]
}

func inspect(ctx context.Context, tx pgx.Tx, d device, o op) (string, error) {
	if err := fiscalDateAllowed(ctx, tx, d.Event, o); err != nil {
		return "", err
	}
	if o.Kind == "contact" {
		if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock(hashtextextended($1,0))", o.Target); err != nil {
			return "", err
		}
		if err := authorizeContactWrite(ctx, tx, d, o.Target); err != nil {
			return "", err
		}
		available, err := contactNameAvailable(ctx, tx, o)
		if err != nil {
			return "", err
		}
		if !available {
			return "Konflikt", nil
		}
		ok, err := lifecycle(ctx, tx, d, o)
		if err != nil {
			return "", err
		}
		if !ok {
			return "Konflikt", nil
		}
		// The date of birth is changed only with donor access; the tax
		// identifier only by reading a register lookup's result, so a change
		// keeps the stored one whatever it sends, as a copy of the contact's
		// fields does. A new donor's date of birth is entered with the
		// donation, by anyone who keeps the books: that reads nothing stored,
		// and only for a contact a donation of the same online batch names. A
		// conflict there refuses the whole batch, the donation included.
		var exists bool
		if err := tx.QueryRow(ctx, "SELECT EXISTS(SELECT FROM directory WHERE id=$1)", o.Target).Scan(&exists); err != nil {
			return "", err
		}
		if !d.Donor && o.Data.Fields["birth"] != "" && (exists || o.Base != 0 || !keepsBooks(d.Role) || !d.Online || !batchDonor(ctx, o.Target)) {
			return "", problem{403, "Access to reporting data is required."}
		}
		// Which contact one was merged into is the merge's alone
		// (contact_merge.go), and a save ends it: whoever is saved here is in
		// use or restored just now (lifecycle), and so a duplicate no more.
		delete(o.Data.Fields, "vbpk")
		delete(o.Data.Fields, "mergedInto")
		var birth, vbpk *string
		var sameName, sameBirth bool
		err = tx.QueryRow(ctx, `SELECT data->'Fields'->>'birth',data->'Fields'->>'vbpk',
			`+namesMatch("data->'Fields'->>'given'", "$2")+` AND `+namesMatch("data->'Fields'->>'family'", "$3")+`,coalesce(data->'Fields'->>'birth','')=$4
			FROM directory WHERE id=$1`, o.Target, o.Data.Fields["given"], o.Data.Fields["family"], o.Data.Fields["birth"]).Scan(&birth, &vbpk, &sameName, &sameBirth)
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return "", err
		}
		kept := map[string]*string{"vbpk": vbpk}
		if !d.Donor && exists {
			kept["birth"] = birth
		}
		// The identifier belongs to the person the register found: a new
		// name or date of birth needs a new lookup.
		if !sameName || d.Donor && !sameBirth {
			kept["vbpk"] = nil
		}
		// The kept values go into the contact only, never into the record of
		// the operation that shares this map.
		o.Data.Fields = maps.Clone(o.Data.Fields)
		for name, value := range kept {
			if value != nil {
				if o.Data.Fields == nil {
					o.Data.Fields = map[string]string{}
				}
				o.Data.Fields[name] = *value
			}
		}
		tag, err := tx.Exec(ctx, "INSERT INTO directory(id,revision,data,device) SELECT $1,1,$2,$3 WHERE $4::bigint=0 OR EXISTS(SELECT 1 FROM directory WHERE id=$1) ON CONFLICT(id) DO UPDATE SET revision=directory.revision+1,data=excluded.data WHERE directory.revision=$4", o.Target, o.Data, d.ID, o.Base)
		if err != nil {
			return "", err
		}
		if tag.RowsAffected() == 0 {
			return "Konflikt", nil
		}
		return "Übernommen", nil
	}
	frozen, err := protectedPeriod(ctx, tx, d, o)
	if err != nil {
		return "", err
	}
	if frozen && d.Online {
		return "", problem{409, inApprovedPeriod}
	}
	if frozen {
		return "Konflikt", nil
	}
	if o.Kind == "attachment-file" {
		return attachBody(ctx, tx, d, o)
	}
	if o.Kind == "attachment" && o.Data.Fields["sha256"] != "" {
		o.Data.Fields["uploadDevice"] = d.ID
	}
	if o.Kind == "attachment" && o.Base > 0 && o.Data.File == "" {
		if err := keepFile(ctx, tx, d, &o); err != nil {
			return "", err
		}
	}
	var rev int64
	var kind, named string
	err = tx.QueryRow(ctx, "SELECT revision,kind,coalesce(data->>'Contact','') FROM entries WHERE event=$1 AND id=$2", d.Event, o.Target).Scan(&rev, &kind, &named)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return "", err
	}
	if rev == 0 && o.Base == 0 {
		var removed bool
		if err := tx.QueryRow(ctx, "SELECT EXISTS(SELECT FROM entry_removals WHERE event=$1 AND target=$2)", d.Event, o.Target).Scan(&removed); err != nil {
			return "", err
		}
		if removed {
			return "Konflikt", nil
		}
	}
	if rev != o.Base || rev > 0 && kind != o.Kind {
		if d.Online && rev != o.Base && o.Base > 0 && strings.HasPrefix(o.Target, "import:") {
			return "", problem{409, "The booking revision has changed. Refresh and compare the current booking with your correction."}
		}
		return "Konflikt", nil
	}
	if o.Data.Contact != "" && o.Data.Contact != named {
		// A booking may not newly name an archived contact. The row lock
		// waits for a merge that is archiving it, which in turn finds this
		// booking if it was saved first.
		var archived bool
		err := tx.QueryRow(ctx, "SELECT coalesce((data->>'Retired')::boolean,false) FROM directory WHERE id=$1 FOR SHARE", o.Data.Contact).Scan(&archived)
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return "", err
		}
		if archived {
			if d.Online {
				return "", problem{409, "This contact has been archived. Select another contact."}
			}
			return "Konflikt", nil
		}
	}
	if rev > 0 && strings.HasPrefix(o.Target, "import:") {
		if err := preserveImport(ctx, tx, d.Event, &o); err != nil {
			return "", err
		}
	}
	if rev > 0 && o.Kind == "source-question" {
		if err := preserveBankLine(ctx, tx, d.Event, &o); err != nil {
			return "", err
		}
	}
	if o.Kind == "price" {
		ok, err := lifecycle(ctx, tx, d, o)
		if err != nil {
			return "", err
		}
		if !ok {
			return "Konflikt", nil
		}
	}
	if err := carryTotal(ctx, tx, d, &o); err != nil {
		return "", err
	}
	assigned, err := allocationValid(ctx, tx, d, o)
	if err != nil {
		return "", err
	}
	if !assigned {
		return "Konflikt", nil
	}
	ok, err := preconditions(ctx, tx, d, o)
	if err != nil {
		return "", err
	}
	if !ok {
		return "Konflikt", nil
	}
	if o.Kind == "original" {
		v := o.Data
		if d.Online {
			next, err := nextOnlineNumber(ctx, tx, d)
			if err != nil {
				return "", err
			}
			if next != v.Number {
				return "", problem{409, "This document number has already been issued. Reload and try again."}
			}
		}
		// Online, anyone who keeps the books issues the original of any
		// booking, from the numbers reserved for their own account; one
		// original per booking is kept by its target in this transaction. An
		// offline device prints before it syncs, so it issues only for the
		// bookings it entered itself, and no two devices print the same one.
		var owner, subjectKind string
		var subjectData data
		err = tx.QueryRow(ctx, "SELECT device::text,kind,data FROM entries WHERE event=$1 AND id=$2 AND kind IN ('sponsorship','payment','donation')", d.Event, v.Reference).Scan(&owner, &subjectKind, &subjectData)
		if errors.Is(err, pgx.ErrNoRows) {
			return "Konflikt", nil
		}
		if err != nil || !d.Online && owner != d.ID || v.Number < d.Block*1000 || v.Number >= d.Block*1000+d.DigitalCount {
			return "", fail("Issuing authority or reserved document numbers are missing.")
		}
		if !json.Valid([]byte(v.Note)) {
			return "", fail("Select an approved document profile.")
		}
		if err := checkReminderRound(ctx, tx, d, v); err != nil {
			return "", err
		}
		previous, match, err := predecessor(ctx, tx, d, v)
		if err != nil {
			return "", err
		}
		if !match {
			return "Konflikt", nil
		}
		if d.Online {
			v, err = renderOriginal(ctx, tx, d, v, subjectData, previous)
			if err != nil {
				return "", err
			}
			requestedDate := o.Data.Date
			o.Data = v
			if o.Data.Date != requestedDate {
				frozen, err := protectedPeriod(ctx, tx, d, o)
				if err != nil {
					return "", err
				}
				if frozen {
					return "Konflikt", nil
				}
			}
		}
		// A reminder asks for the open amount of a sponsorship invoice.
		if v.Fields["series"] == "reminder" && subjectKind != "sponsorship" {
			return "", fail("A payment reminder belongs to a sponsorship.")
		}
		if v.Fields["series"] == "confirmation" {
			var snap struct {
				Profile       string
				ReceivedCents *int64
			}
			if json.Unmarshal([]byte(v.Note), &snap) != nil || snap.Profile != subjectKind+"_confirmation_a4" || snap.ReceivedCents == nil || subjectData.Amount == nil || *snap.ReceivedCents != *subjectData.Amount {
				return "", fail("The confirmation does not match the payment received.")
			}
		}
		pdf, doc, archiveErr := checkArchive(d, v)
		if archiveErr != nil {
			return "", archiveErr
		}
		tag, err := tx.Exec(ctx, "INSERT INTO originals(event,subject,number,device,pdf,docx,snapshot,previous_number) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING", d.Event, archiveKey(v), v.Number, d.ID, pdf, doc, v.Note, previous)
		if err != nil {
			return "", err
		}
		if tag.RowsAffected() == 0 {
			return "Konflikt", nil
		}
	}
	allowed, err := checkReimbursements(ctx, tx, d, o)
	if err != nil {
		return "", err
	}
	if !allowed {
		return "Konflikt", nil
	}
	if o.Kind == "payment" {
		parent := "sponsorship"
		var limit, paid int64
		// A withdrawn pledge keeps the payments it has and takes no other.
		var withdrawn bool
		err = tx.QueryRow(ctx, `SELECT (data->>'Amount')::bigint,coalesce(data->'Fields'->>'pledge','')='Zurückgezogen' AND NOT EXISTS(
			SELECT FROM entries p WHERE p.event=$1 AND p.id=$4 AND p.kind='payment' AND p.data->>'Reference'=$2)
			FROM entries WHERE event=$1 AND id=$2 AND kind=$3`, d.Event, o.Data.Reference, parent, o.Target).Scan(&limit, &withdrawn)
		if errors.Is(err, pgx.ErrNoRows) {
			return "Konflikt", nil
		}
		if err != nil {
			return "", err
		}
		if withdrawn && d.Online {
			return "", fail("A withdrawn pledge receives no payment.")
		}
		if withdrawn {
			return "Konflikt", nil
		}
		err = tx.QueryRow(ctx, "SELECT coalesce(sum((data->>'Amount')::bigint),0)::bigint FROM entries WHERE event=$1 AND kind=$2 AND data->>'Reference'=$3 AND id<>$4", d.Event, o.Kind, o.Data.Reference, o.Target).Scan(&paid)
		if err != nil {
			return "", err
		}
		if paid+*o.Data.Amount > limit {
			return "Konflikt", nil
		}
	}
	if o.Kind == "donor-link" {
		if err := checkDonorLink(ctx, tx, d, o); err != nil {
			return "", err
		}
	}
	if o.Kind == "handover" {
		valid, err := validHandover(ctx, tx, d, o)
		if err != nil {
			return "", err
		}
		if !valid {
			return "Konflikt", nil
		}
	}
	if o.Kind == "wallet" {
		delete(o.Data.Fields, "owner")
		if o.Base > 0 {
			hints, err := catalogWalletFields(ctx, tx, d.Event, o.Target, o.Data.Fields)
			if err != nil {
				return "", err
			}
			o.Data.Fields = hints
		}
	}
	if o.Kind == "opening" && o.Base > 0 {
		if o.Data.Fields, err = keptYearSource(ctx, tx, d, o); err != nil {
			return "", err
		}
	}
	if err = retainPrior(ctx, tx, d, o); err != nil {
		return "", err
	}
	_, err = tx.Exec(ctx, "INSERT INTO entries(event,id,revision,device,kind,data) VALUES($1,$2,1,$3,$4,$5) ON CONFLICT(event,id) DO UPDATE SET revision=entries.revision+1,data=excluded.data", d.Event, o.Target, d.ID, o.Kind, o.Data)
	if err == nil && o.Kind == "attachment" && o.Data.Reference != "" {
		// Its receipt is there, so nobody has to send one any more, and nothing says that it needs none.
		if _, _, err = endRequest(ctx, tx, d.Event, o.Data.Reference); err == nil {
			_, err = tx.Exec(ctx, "DELETE FROM own_receipts WHERE event=$1 AND entry=$2 AND proof=$3", d.Event, o.Data.Reference, proofNone)
		}
	}
	return "Übernommen", err
}

// What an entry that no longer fits the records is refused with.
const conflictRefused = "This entry conflicts with the current records. Refresh and check its details."

func accept(ctx context.Context, tx pgx.Tx, d *device, o op) error {
	if !o.yearCarry && slices.ContainsFunc(yearLink, func(name string) bool { return o.Data.Fields[name] != "" }) {
		return fail("Select the prior-year source through the confirmed carry-forward.")
	}
	var old []byte
	var owner string
	if !idPattern.MatchString(o.ID) {
		return fail("Invalid transaction ID.")
	}
	var storedSeq int64
	err := tx.QueryRow(ctx, "SELECT digest,device::text,seq FROM operations WHERE id=$1", o.ID).Scan(&old, &owner, &storedSeq)
	if d.Online {
		o.Seq = d.Last + 1
		if err == nil {
			o.Seq = storedSeq
		}
	}
	raw, _ := json.Marshal(o)
	digest := hash(string(raw))
	if err == nil {
		if owner != d.ID || subtle.ConstantTimeCompare(old, digest) != 1 {
			return fail("This transaction ID already exists with different details.")
		}
		return nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return err
	}
	if d.Closed || d.Sealed || (d.Role != roleAdmin && d.Role != roleWrite) {
		return problem{403, "Entry is locked."}
	}
	// The organization profile names the sender in every workspace's documents.
	if o.Kind == "organization" && d.Role != roleAdmin {
		return problem{403, "Only an administrator changes the organization profile."}
	}
	if o.Seq != d.Last+1 {
		return fail("The device sequence is incomplete.")
	}
	// A booking of one's own that could still be deleted is corrected without
	// a typed reason; the history keeps both versions under a fixed note.
	if d.Online && o.Base > 0 && short(o.Data.Note, 3) && slices.Contains(journalKinds, o.Kind) {
		free, err := ownOpenBooking(ctx, tx, *d, o.Target)
		if err != nil {
			return err
		}
		if free {
			o.Data.Note = ownCorrectionNote
		}
	}
	if o.Waiting {
		if err = takeWaitingReceipt(ctx, tx, *d, &o); err != nil {
			return err
		}
	}
	if err = validate(o, d.Online && d.Accounts); err != nil {
		return err
	}
	if d.Online && o.Kind == "original" && (o.Data.PDF != "" || o.Data.DOCX != "") {
		return fail("Original files are generated by the server. Reload the application.")
	}
	if o.Kind == "contact" {
		// A tax identifier comes only from a register lookup's result: one a
		// device sends is dropped before the operation is stored, a conflict
		// included.
		delete(o.Data.Fields, "vbpk")
	}
	outcome := "Konflikt"
	if d.IncidentState != "returning" {
		outcome, err = inspect(ctx, tx, *d, o)
		if err != nil {
			return err
		}
	}
	if d.Online && outcome == "Konflikt" {
		return problem{409, conflictRefused}
	}
	if o.Kind == "organization" && outcome == "Übernommen" {
		if err = profileChangeInTurn(ctx, tx, d.Event); err != nil {
			return err
		}
	}
	if o.Kind == "original" && outcome == "Konflikt" {
		if o.Data.Number < d.Block*1000 || o.Data.Number >= d.Block*1000+d.DigitalCount {
			return fail("This number is outside the range reserved for the device.")
		}
		if _, _, err := checkArchive(*d, o.Data); err != nil {
			return err
		}
	}
	var localTime *time.Time
	if o.LocalTime != "" {
		t, err := time.Parse(time.RFC3339Nano, o.LocalTime)
		if err != nil {
			return fail("Invalid device time.")
		}
		localTime = &t
	}
	_, err = tx.Exec(ctx, "INSERT INTO operations(id,event,device,seq,digest,target,base,kind,data,outcome,local_time) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)", o.ID, d.Event, d.ID, o.Seq, digest, o.Target, o.Base, o.Kind, o.Data, outcome, localTime)
	if err != nil {
		return err
	}
	d.Last = o.Seq
	if outcome == "Übernommen" && (o.Kind == "contact" || o.Kind == "price") && (o.Data.Fields["lifecycle"] == "Archiviert" || o.Data.Fields["lifecycle"] == "Wiederhergestellt") {
		return audit(ctx, tx, d.Event, d.User, o.Data.Fields["lifecycle"], o.ID)
	}
	return audit(ctx, tx, d.Event, d.User, outcome, o.ID)
}
func (a *app) syncEvent(ctx context.Context, w http.ResponseWriter, r *http.Request) (any, error) {
	var q request
	if err := read(r, &q); err != nil {
		return nil, err
	}
	if len(q.Ops) > 256 {
		return nil, fail("Save at most 256 entries at a time.")
	}
	originals := 0
	for _, operation := range q.Ops {
		if operation.Kind == "original" {
			originals++
		}
	}
	if originals > 1 {
		return nil, fail("Issue one original at a time.")
	}
	if q.Bank != nil && (len(q.Ops) == 0 || len(q.Bank.Bookings) != 0) {
		return nil, fail("Invalid input.")
	}
	if r.URL.Path == "/api/online" && q.Resolve != "" && (len(q.Ops) != 0 || len(q.Prints) != 0) {
		return nil, fail("Resolve discrepancies in a separate request.")
	}
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	snapshotOnly := r.URL.Path == "/api/online" && len(q.Ops) == 0 && len(q.Prints) == 0 && q.Resolve == "" && q.Action == ""
	opts := pgx.TxOptions{}
	if q.EvidenceSnapshot {
		if !snapshotOnly || q.CheckOperation != "" || q.ClosingPreview {
			return nil, fail("Request an evidence snapshot separately from changes and other checks.")
		}
		// Journal, allocations, close status and originals must describe one point in time.
		opts.IsoLevel = pgx.RepeatableRead
		// A first online device is created under the event lock in its own short
		// transaction, so the snapshot itself never locks or writes.
		if err := a.ensureOnlineDevice(ctx, r, r.URL.Query().Get("event")); err != nil {
			return nil, err
		}
	}
	tx, err := a.db.BeginTx(ctx, opts)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	const closeYear = "Geschäftsjahr abschließen"
	// A closing note goes with a closing only, and stays short enough for the report.
	q.ClosingNote = strings.TrimSpace(q.ClosingNote)
	if q.ClosingNote != "" && (q.Action != "Abschluss" && q.Action != closeYear || utf8.RuneCountInString(q.ClosingNote) > 500) {
		return nil, fail("A closing note goes with a closing and has up to 500 characters.")
	}
	if q.Action == closeYear {
		// yearForClosure admits only Admin and Write accounts, also for an
		// already closed cashbook, so the role is checked before the exclusive lock.
		if err = requireBookkeeper(ctx, tx, r); err != nil {
			return nil, err
		}
		if _, err = tx.Exec(ctx, "SELECT pg_advisory_xact_lock(751025)"); err != nil {
			return nil, err
		}
	}
	var d device
	if q.ClosingPreview && (!snapshotOnly || q.CheckOperation != "") {
		return nil, fail("Run the closing checks separately from changes.")
	}
	if q.CheckOperation != "" {
		if !snapshotOnly || !idPattern.MatchString(q.CheckOperation) {
			return nil, fail("Check one submitted operation without making changes.")
		}
		// Serialize with a write already holding the workspace lock. A late retry
		// of the original request is also safe through accept's operation ID.
		d, err = lockOnlineEvent(ctx, tx, r, r.URL.Query().Get("event"))
		if err != nil {
			return nil, err
		}
		var applied bool
		err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT FROM operations WHERE id=$1 AND event=$2 AND device=$3 AND outcome='Übernommen')",
			q.CheckOperation, d.Event, d.ID).Scan(&applied)
		if err != nil {
			return nil, err
		}
		return map[string]bool{"applied": applied}, tx.Commit(ctx)
	}
	if snapshotOnly {
		d, err = onlineWorkspace(ctx, tx, r, r.URL.Query().Get("event"), true)
	} else {
		d, err = lock(ctx, tx, r)
	}
	if err != nil {
		return nil, err
	}
	if d.Online && q.Action == "Ende" {
		return nil, fail("Online entries are saved immediately.")
	}
	if d.IncidentState == "returning" && (q.Resolve != "" || q.Action != "" && q.Action != "Ende") {
		return nil, problem{403, "A returning device may only reconcile its data and confirm the end of entry."}
	}
	if err = lockBatchPeriods(ctx, tx, d.Event, q.Ops, q.Action == "Abschluss" || q.Action == closeYear, q.Resolve); err != nil {
		return nil, err
	}
	if err = lockBatchResources(ctx, tx, q.Ops); err != nil {
		return nil, err
	}
	donors := withBatchDonors(ctx, q.Ops)
	for _, o := range q.Ops {
		if err = accept(donors, tx, &d, o); err != nil {
			return nil, err
		}
	}
	if q.Bank != nil {
		if err = q.Bank.withEntry(ctx, tx, &d); err != nil {
			return nil, err
		}
	}
	acceptedPrints, err := acceptPrintLog(ctx, tx, d, q.Prints)
	if err != nil {
		return nil, err
	}
	if q.Resolve != "" {
		if !keepsBooks(d.Role) || d.Closed || short(q.Reason, 3) {
			return nil, fail("Write access, an open workspace and a reason are required to resolve this issue.")
		}
		var o op
		origin := d
		err = tx.QueryRow(ctx, "SELECT o.id::text,o.target,o.kind,o.data,x.id::text,x.username,u.role,x.donor_access,x.block,x.incident_state,o.seq,x.digital_count FROM operations o JOIN devices x ON x.id=o.device JOIN users u ON u.name=x.username WHERE o.id=$1 AND o.event=$2 AND o.outcome='Konflikt'", q.Resolve, d.Event).Scan(&o.ID, &o.Target, &o.Kind, &o.Data, &origin.ID, &origin.User, &origin.Role, &origin.Donor, &origin.Block, &origin.IncidentState, &o.Seq, &origin.DigitalCount)
		if err != nil {
			return nil, fail("This conflict is unknown or has already been resolved.")
		}
		// The organization profile names the sender in every workspace's
		// documents, so only an administrator decides a conflict over it.
		if o.Kind == "organization" && d.Role != roleAdmin {
			return nil, problem{403, "Only an administrator changes the organization profile."}
		}
		if o.Kind == "organization" && q.Choice == "übernehmen" {
			if err = profileChangeInTurn(ctx, tx, d.Event); err != nil {
				return nil, err
			}
		}
		if q.Choice == "übernehmen" {
			if o.Kind == "original" && q.Last != 0 {
				return nil, fail("An issued original cannot be changed.")
			}
			var current int64
			if err = tx.QueryRow(ctx, "SELECT coalesce(max(revision),0) FROM entries WHERE event=$1 AND id=$2", d.Event, o.Target).Scan(&current); err != nil {
				return nil, err
			}
			if o.Kind == "contact" {
				if err = tx.QueryRow(ctx, "SELECT coalesce(max(revision),0) FROM directory WHERE id=$1", o.Target).Scan(&current); err != nil {
					return nil, err
				}
			}
			if current != q.Last {
				return nil, fail("The data has changed. Check it again.")
			}
			o.Base = current
			if o.Kind == "contact" && current == 0 {
				available, err := contactNameAvailable(ctx, tx, o)
				if err != nil {
					return nil, err
				}
				if !available {
					if o.Data.Fields == nil {
						o.Data.Fields = map[string]string{}
					}
					// Shared with every device of the workspace: a neutral
					// distinction, never the administrator's explanation.
					o.Data.Fields["distinct"] = "Konflikt " + q.Resolve[:min(8, len(q.Resolve))]
				}
			}
			if q.Account != "" || q.Destination != "" {
				if !d.Accounts || !slices.Contains(accountEntries, o.Kind) || q.Destination != "" && !slices.Contains(transferEntries, o.Kind) {
					return nil, fail("The account resolution does not match this transaction.")
				}
				if q.Account != "" {
					o.Data.Account = q.Account
				}
				if q.Destination != "" {
					o.Data.To = q.Destination
				}
				if err = auditDecision(ctx, tx, d.Event, d.User, "Kontozuordnung geklärt · "+auditWithheld, o.ID, q.Reason); err != nil {
					return nil, err
				}
			}
			if current > 0 && short(o.Data.Note, 3) {
				// The entry note is shared data; the explanation stays in the
				// protected decision record written below.
				o.Data.Note = "Konflikt übernommen"
			}
			if err = validate(o, d.Accounts); err != nil {
				return nil, err
			}
			// The one who takes an assignment of a donor over needs the access
			// it was made with.
			if o.Kind == "donor-link" && !d.Donor {
				return nil, problem{403, "Unlock the reporting data to assign a donor."}
			}
			outcome, err := inspect(ctx, tx, origin, o)
			if err != nil {
				return nil, err
			}
			if outcome == "Konflikt" {
				return nil, fail("The entries still conflict.")
			}
		} else if q.Choice != "beibehalten" {
			return nil, fail("Enter a resolution.")
		}
		_, err = tx.Exec(ctx, "UPDATE operations SET outcome='Geklärt' WHERE id=$1", q.Resolve)
		if err != nil {
			return nil, err
		}
		if err = auditDecision(ctx, tx, d.Event, d.User, q.Choice+": "+auditWithheld, q.Resolve, q.Reason); err != nil {
			return nil, err
		}
	}
	if q.Action == "Ende" {
		var missingFile bool
		if err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM entries WHERE event=$1 AND kind='attachment' AND data->'Fields'->>'uploadDevice'=$2 AND coalesce(data->>'File','')='')`, d.Event, d.ID).Scan(&missingFile); err != nil {
			return nil, err
		}
		if missingFile {
			return nil, fail("Upload the missing supporting document first.")
		}
		if len(acceptedPrints) != len(q.Prints) {
			return nil, fail("Reconcile reprints with the stored original first.")
		}
		if q.Last != d.Last {
			return nil, fail("Sync the latest changes first.")
		}
		if d.IncidentState == "returning" {
			var open bool
			if err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM operations WHERE device=$1 AND outcome='Konflikt')", d.ID).Scan(&open); err != nil {
				return nil, err
			}
			if open {
				return nil, fail("Resolve returned-device transactions individually first.")
			}
			if _, err = tx.Exec(ctx, "UPDATE devices SET incident=NULL,incident_state='' WHERE id=$1", d.ID); err != nil {
				return nil, err
			}
			d.IncidentState = ""
			if err = audit(ctx, tx, d.Event, d.User, "Rückkehr abgeglichen und bestätigt", d.ID); err != nil {
				return nil, err
			}
		}
		d.Sealed = true
		if err = audit(ctx, tx, d.Event, d.User, "Erfassungsende", d.ID); err != nil {
			return nil, err
		}
	}
	if !snapshotOnly {
		if _, err = tx.Exec(ctx, "UPDATE devices SET last_seq=$1,sealed=$2,last_seen=now() WHERE id=$3", d.Last, d.Sealed, d.ID); err != nil {
			return nil, err
		}
	}
	if q.ReceiptOnly && d.Online && q.Action == "" && q.Resolve == "" && len(q.Ops) != 0 {
		return map[string]any{"saved": true}, tx.Commit(ctx)
	}
	// Evidence exports retain the files in their repeatable-read snapshot, or
	// the receipts' revisions, by which the page asks for each: all in one answer
	// can be too much. Older clients and closure checks use the full representation.
	files := withFiles
	switch {
	case q.EvidenceSnapshot && q.ReceiptsApart:
		files = withoutReceipts
	case d.Online && !q.EvidenceSnapshot && !q.ClosingPreview && q.Action == "":
		files = filesFor(r)
	}
	// Read before the entries, which so hold every booking the latest check was made with. With a
	// change in between, the state is an earlier one, which no cash audit is recorded for.
	var cash *cashState
	var receipts waitingCount
	var state string
	if d.Online && keepsBooks(d.Role) {
		if state, err = booksState(ctx, tx, d.Event); err != nil {
			return nil, err
		}
		if cash, err = cashToCheck(ctx, tx, d.Event); err != nil {
			return nil, err
		}
		if receipts, err = countWaiting(ctx, tx); err != nil {
			return nil, err
		}
	}
	entries, conflicts, err := workspaceRows(ctx, tx, d, files)
	if err != nil {
		return nil, err
	}
	// Sync snapshots may be retained on devices. Only return the state and
	// opaque references. Personal sessions must request the explanation separately.
	deviceRows, err := tx.Query(ctx, `SELECT d.id::text,d.name,d.sealed,d.incident_state,d.last_seq,
 coalesce(initial_evidence.audit_id::text,''),coalesce(latest_evidence.audit_id::text,'')
 FROM devices d
 LEFT JOIN LATERAL (SELECT a.id FROM audit a WHERE $2 AND d.incident_state<>''
   AND a.event=d.event AND a.subject=d.id::text AND split_part(a.action,' · ',1)='Gerät vermisst'
   ORDER BY a.id DESC LIMIT 1) initial ON true
 LEFT JOIN LATERAL (SELECT ref.audit_id FROM (
     SELECT e.audit_id, 0 AS preference FROM decision_evidence e WHERE e.audit_id=initial.id
     UNION ALL
     -- Migration 045 moved the reason of an incident recorded before 039 into
     -- a later decision for the same device. Only a reason protected after
     -- this incident row can belong to it.
     SELECT m.id, 1 FROM audit m JOIN decision_evidence e ON e.audit_id=m.id
     WHERE m.event=d.event AND m.subject=d.id::text AND m.id>initial.id
       AND m.action LIKE 'Begründung geschützt · Vorfall · %') ref
   ORDER BY ref.preference, ref.audit_id DESC LIMIT 1) initial_evidence ON true
 LEFT JOIN LATERAL (SELECT a.id FROM audit a WHERE $2 AND d.incident_state IN ('incomplete','returning')
   AND a.event=d.event AND a.subject=d.id::text AND a.id>coalesce(initial.id,0)
   AND split_part(a.action,' · ',1)=CASE d.incident_state
     WHEN 'incomplete' THEN 'Ausnahmeentscheid – Abschluss unvollständig'
     WHEN 'returning' THEN 'Gerät zurück – ausstehende Vorgänge einzeln prüfen' END
   ORDER BY a.id DESC LIMIT 1) latest ON true
 LEFT JOIN decision_evidence latest_evidence ON latest_evidence.audit_id=latest.id
 WHERE d.event=$1 AND NOT d.online_actor ORDER BY d.name,d.id`, d.Event, d.Role == roleAdmin)
	if err != nil {
		return nil, err
	}
	devices, err := pgx.CollectRows(deviceRows, pgx.RowToStructByPos[deviceInfo])
	if err != nil {
		return nil, err
	}
	pending, err := unsealedDevices(ctx, tx, d.Event)
	if err != nil {
		return nil, err
	}
	if q.ClosingPreview {
		checks, err := closingPreview(ctx, tx, d, entries, pending, len(conflicts))
		if err != nil {
			return nil, err
		}
		return checks, tx.Commit(ctx)
	}
	var year fiscalYear
	if q.Action == closeYear {
		year, err = yearForClosure(ctx, tx, d)
		if err != nil {
			return nil, err
		}
		if !year.Closed {
			if err = checkYearEvents(ctx, tx, year.ID, d.Event); err != nil {
				return nil, err
			}
			balances, err := yearAccountBalances(ctx, tx, year.ID)
			if err != nil {
				return nil, err
			}
			if problems := annualAccountProblems(balances); len(problems) > 0 {
				return nil, problems[0]
			}
		}
	}
	alreadyClosed := d.Closed
	// The note is stored with the general cashbook's closing; one already closed keeps its own.
	if q.ClosingNote != "" && q.Action == closeYear && alreadyClosed {
		return nil, fail("The general cashbook is already closed; its closing note stays as recorded.")
	}
	if q.Action == "Abschluss" || q.Action == closeYear && !alreadyClosed {
		action := "Veranstaltungsabschluss"
		if q.Action == closeYear {
			action = "Kassenbuch abgeschlossen"
		}
		if err = closeWorkspace(ctx, tx, &d, entries, pending, len(conflicts), q.ClosingNote, action); err != nil {
			return nil, err
		}
	}
	if q.Action == closeYear && !year.Closed {
		if alreadyClosed {
			if err = validateSettlement(entries); err != nil {
				return nil, fail(err.Error())
			}
			if err = checkOpenPayments(entries); err != nil {
				return nil, err
			}
			if err = validateCarry(ctx, tx, d.Event, entries); err != nil {
				return nil, err
			}
		}
		if _, err = tx.Exec(ctx, "UPDATE fiscal_years SET closed=true WHERE id=$1", year.ID); err != nil {
			return nil, err
		}
		if err = audit(ctx, tx, d.Event, d.User, "Geschäftsjahr abgeschlossen", year.ID); err != nil {
			return nil, err
		}
	}
	// A closing has read every file, and the page that asked for it wants none of them.
	if d.Online && !q.EvidenceSnapshot {
		for i := range entries {
			entries[i].leaveFiles(filesFor(r))
		}
	}
	prices, err := priceHistory(ctx, tx, d.Event)
	if err != nil {
		return nil, err
	}
	closingNote := ""
	if d.Closed {
		var note *string
		err = tx.QueryRow(ctx, "SELECT note FROM event_closures WHERE event=$1 ORDER BY version DESC LIMIT 1", d.Event).Scan(&note)
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return nil, err
		}
		if note != nil {
			closingNote = *note
		}
	}
	out := map[string]any{"closingNote": closingNote, "priceHistory": prices, "acknowledgedPrints": acceptedPrints, "incidentState": d.IncidentState, "entries": entries, "conflicts": conflicts, "sealed": d.Sealed, "pending": pending, "devices": devices, "accounts": d.Accounts, "closed": d.Closed, "last": d.Last}
	if cash != nil {
		out["cash"] = cash
	}
	if d.Online {
		if out["cashAudits"], err = cashAudits(ctx, tx, d.Event, entries); err != nil {
			return nil, err
		}
		if out["bankStatements"], err = statementsCompared(ctx, tx, d.Event); err != nil {
			return nil, err
		}
		if out["ownReceipts"], err = ownReceipts(ctx, tx, d.Event); err != nil {
			return nil, err
		}
	}
	// What auditors ask about the bookings, and where a message waits for this account.
	if d.Online && seesReports(d.Role) {
		if out["questions"], err = bookingMessages(ctx, tx, d); err != nil {
			return nil, err
		}
		if out["asked"], err = askedBookings(ctx, tx, d); err != nil {
			return nil, err
		}
	}
	// The receipt slips printed for the paper cashbook, with the number each states.
	if d.Online && keepsBooks(d.Role) {
		out["waitingReceipts"], out["readReceipts"] = receipts.Waiting, receipts.Read
		if out["receiptLinks"], out["receiptRequests"], err = receiptLinks(ctx, tx); err != nil {
			return nil, err
		}
		slips, err := slipState(ctx, tx, d.Event)
		if err != nil {
			return nil, err
		}
		out["slips"], out["booksState"] = slips, state
		if out["earmarked"], err = earmarkedFunds(ctx, tx, d.Event); err != nil {
			return nil, err
		}
	}
	// How many deleted bookings could be entered again.
	if d.Online && keepsBooks(d.Role) && !d.Closed {
		var removed int64
		if err = tx.QueryRow(ctx, "SELECT count(*) FROM "+removedBookingRows, d.Event, bookingKinds).Scan(&removed); err != nil {
			return nil, err
		}
		out["removed"] = removed
	}
	// Documents of every workspace name the organization as last recorded.
	if profile, found, err := installationProfile(ctx, tx); err != nil {
		return nil, err
	} else if found {
		out["organization"], out["organizationVersion"] = profile.Data, profile.Version
	}
	if d.Online {
		if err = onlineDetails(ctx, tx, d, out); err != nil {
			return nil, err
		}
		if err = assignmentDetails(ctx, tx, d, out); err != nil {
			return nil, err
		}
	}
	if q.EvidenceSnapshot {
		var captured time.Time
		if err := tx.QueryRow(ctx, "SELECT transaction_timestamp()").Scan(&captured); err != nil {
			return nil, err
		}
		out["synced"] = captured
		out["allocations"], err = walletReceiptHistory(ctx, tx, d.Event, d.Role, d.User)
		if err != nil {
			return nil, err
		}
	}
	return out, tx.Commit(ctx)
}

// latePostingIDs names the postings an observed balance no longer covers, by
// the rule checkBalance applies: dated after it, or recorded after it was
// confirmed. The web's latePostings follows the same rule. Each is named with
// its revision, so a posting corrected meanwhile is named anew.
func latePostingIDs(entries []row, accounts bool) []string {
	standing, _ := standingBalances(entries, accounts)
	observed := map[string]data{}
	for _, r := range standing {
		if r.Kind == "actual" && r.Data.Amount != nil {
			observed[balanceAccount(r.Data, accounts)] = r.Data
		}
	}
	late := []string{}
	for _, r := range standing {
		v := r.Data
		for key := range balanceEffect(r, accounts) {
			balance, ok := observed[key]
			if !ok || balance.BalanceOrder <= 0 {
				continue
			}
			if v.Date > balance.Date || v.BalanceOrder <= 0 || v.BalanceOrder >= balance.BalanceOrder {
				late = append(late, fmt.Sprintf("%s:%d", r.ID, r.Revision))
				break
			}
		}
	}
	return late
}

// cashKinds are the entries that hold or move a workspace's own cash.
var cashKinds = map[string]bool{
	"wallet": true, "account": true, "count": true, "opening": true, "actual": true,
	"income": true, "payment": true, "donation": true, "presale": true, "card": true, "deposit": true,
	"expense": true, "reimbursement": true, "fee": true, "deposit-return": true, "refund": true,
	"transfer": true, "return": true, "skim": true, "supply": true, "payout": true, "cashback": true,
}

// eventBalance checks an event's cash before it closes. An event that only
// collects bookings of the general cashbook has no wallet and no cash of its
// own: there is nothing to open, count or observe, and it closes without.
// An event starts at zero unless an opening balance was recorded: its change
// money is counted in the wallets and never part of its revenue.
func eventBalance(ctx context.Context, tx pgx.Tx, d device, entries []row) error {
	var general bool
	if err := tx.QueryRow(ctx, "SELECT general_ledger FROM events WHERE id=$1", d.Event).Scan(&general); err != nil {
		return err
	}
	if general {
		return checkBalance(entries, d.Accounts, false)
	}
	for _, r := range entries {
		if cashKinds[r.Kind] {
			return checkBalance(entries, d.Accounts, true)
		}
	}
	return nil
}

// checkBalance compares the book balance with the observed balances. With
// zeroOpening a workspace without any opening balance starts at zero. Balances
// recorded within the span, as for an earlier period, are checked on their day.
func checkBalance(entries []row, accounts, zeroOpening bool) error {
	configured := map[string]bool{}
	balances := map[string]int64{}
	if accounts {
		for _, r := range entries {
			if r.Kind == "account" || r.Kind == "wallet" {
				configured[r.ID] = true
				balances[r.ID] = 0
			}
		}
	}
	actual := map[string]data{}
	postings := map[string][]data{}
	opened := map[string]bool{}
	standing, within := standingBalances(entries, accounts)
	for _, r := range standing {
		v := r.Data
		if v.Amount == nil {
			continue
		}
		account := balanceAccount(v, accounts)
		switch r.Kind {
		case "actual":
			if _, ok := actual[account]; ok {
				return fail("Multiple observed balances exist for the same account.")
			}
			actual[account] = v
		case "opening":
			if opened[account] {
				return fail("Multiple opening balances exist for the same account.")
			}
			opened[account] = true
		}
		for key, n := range balanceEffect(r, accounts) {
			balances[key] += n
			postings[key] = append(postings[key], v)
		}
	}
	if err := checkRepeatedBalances(standing, within, accounts); err != nil {
		return err
	}
	// A record without an account is named as that, not as a missing balance.
	if accounts {
		for k := range balances {
			if !configured[k] {
				return fail("The balance differs or an account assignment is missing.")
			}
		}
	}
	// Starting from zero, the workspace still needs its observed balance: in
	// total, or with account assignment for the accounts it defines.
	if zeroOpening && len(opened) == 0 && len(balances) == 0 {
		if accounts {
			return fail("An opening balance and complete observed balances are required.")
		}
		balances["Gesamt"] = 0
	}
	if len(opened) == 0 && !zeroOpening || len(balances) != len(actual) {
		return fail("An opening balance and complete observed balances are required.")
	}
	for k, n := range balances {
		v, ok := actual[k]
		if !ok || *v.Amount != n {
			return fail("The balance differs or an account assignment is missing.")
		}
		if v.BalanceOrder <= 0 {
			return fail("Reconfirm the observed balance before closing.")
		}
		for _, posting := range postings[k] {
			if posting.Date > v.Date || posting.BalanceOrder <= 0 || posting.BalanceOrder >= v.BalanceOrder {
				return fail("Confirm the observed balance again after the final posting.")
			}
		}
	}
	return nil
}
func (a *app) metrics(w http.ResponseWriter, r *http.Request) {
	var dbBytes, backupAt, stale, broken, checked, held, compared int64
	var open, clashes int
	err := a.db.QueryRow(r.Context(), "SELECT (SELECT count(*) FROM devices WHERE NOT online_actor AND NOT sealed),(SELECT count(*) FROM operations WHERE outcome='Konflikt'),pg_database_size(current_database()),(SELECT coalesce(extract(epoch FROM max(completed_at)),0)::bigint FROM backup_history),(SELECT count(*) FROM devices WHERE NOT online_actor AND NOT sealed AND last_seen<now()-interval '24 hours'),"+
		"coalesce((SELECT (outcome='broken')::int FROM audit_checks WHERE outcome<>'unfinished' ORDER BY id DESC LIMIT 1),0),"+
		"coalesce((SELECT extract(epoch FROM at)::bigint FROM audit_checks WHERE outcome<>'unfinished' ORDER BY id DESC LIMIT 1),0),"+
		"(books_held() IS NOT NULL)::int,coalesce((SELECT extract(epoch FROM at)::bigint FROM book_checks ORDER BY id DESC LIMIT 1),0)").Scan(&open, &clashes, &dbBytes, &backupAt, &stale, &broken, &checked, &held, &compared)
	if err != nil {
		http.Error(w, "unavailable", 503)
		return
	}
	w.Header().Set("Content-Type", "text/plain")
	fmt.Fprintf(w, "bonfire_online_request_errors_total %d\n", onlineSaveErrors.Load())
	fmt.Fprintf(w, "bonfire_devices_unsealed %d\nbonfire_conflicts_open %d\nbonfire_database_bytes %d\nbonfire_last_backup_timestamp_seconds %d\nbonfire_devices_stale %d\nbonfire_sync_errors_total %d\nbonfire_request_errors_total %d\n", open, clashes, dbBytes, backupAt, stale, rejectedSync.Load(), failedRequests.Load())
	fmt.Fprintf(w, "bonfire_audit_log_broken %d\nbonfire_audit_log_checked_timestamp_seconds %d\n", broken, checked)
	fmt.Fprintf(w, "bonfire_books_held %d\nbonfire_books_checked_timestamp_seconds %d\n", held, compared)
}

// A workspace is read with the files kept in it, or without: FileAvailable
// then tells that there is one, to be asked for when somebody opens it.
type fileReading int

const (
	withFiles fileReading = iota
	withoutReceipts
	withoutAnyFile
)

// filesFor tells what a page can do without: all files, as each has a route of
// its own. A page opened before issued documents had one (issuedDocument) says
// nothing of them, and still gets them with the entries.
func filesFor(r *http.Request) fileReading {
	switch {
	case r.Header.Get("X-Bonfire-Attachments") != "metadata":
		return withFiles
	case r.Header.Get("X-Bonfire-Originals") != "metadata":
		return withoutReceipts
	}
	return withoutAnyFile
}

// leaveFiles takes the files out of an entry that was read with them, as far as
// the given reading goes without.
func (r *row) leaveFiles(files fileReading) {
	v := &r.Data
	if r.Kind == "attachment" && files != withFiles && v.File != "" {
		v.File, v.FileAvailable = "", true
	}
	if r.Kind == "original" && files == withoutAnyFile && v.PDF+v.DOCX != "" {
		v.FileAvailable = v.PDF != "" && v.DOCX != ""
		v.PDF, v.DOCX = "", ""
	}
}

// workspaceRows reads a workspace's entries and open conflicts as its owner
// may see them; a closing checks and records these.
func workspaceRows(ctx context.Context, tx pgx.Tx, d device, files fileReading) ([]row, []clash, error) {
	source, body := "settlement_entries", "j.data"
	if files != withFiles {
		source = "online_settlement_entries"
	}
	if files == withoutAnyFile {
		body = `CASE WHEN j.kind='original' THEN j.data-'PDF'-'DOCX'||jsonb_build_object('FileAvailable',
			coalesce(j.data->>'PDF','')<>'' AND coalesce(j.data->>'DOCX','')<>'') ELSE j.data END`
	}
	rows, err := tx.Query(ctx, `SELECT j.id,j.kind,j.device::text,j.revision,
		`+body+` || CASE WHEN a.active IS FALSE THEN jsonb_build_object('Fields',coalesce(nullif(j.data->'Fields','null'::jsonb),'{}'::jsonb)||jsonb_build_object('masterInactive','ja'))
		   ELSE '{}'::jsonb END
		|| CASE WHEN j.id LIKE 'import:%' AND j.revision>1 AND j.data->>'ImportNote' IS NULL THEN
			jsonb_strip_nulls(jsonb_build_object('ImportNote',(SELECT h.data->>'Note' FROM journal_history h
			WHERE h.event=j.event AND h.target=j.id AND h.direction=1 AND h.revision=1 ORDER BY h.id LIMIT 1)))
		   ELSE '{}'::jsonb END FROM `+source+` j LEFT JOIN fire_account_links l ON (j.event,j.id)=(l.event,l.local_id)
		LEFT JOIN fire_accounts a ON a.id=l.account WHERE j.event=$1 AND j.kind<>'contact'
		UNION ALL SELECT id,'contact',device::text,revision,data FROM directory c WHERE `+contactVisible+" ORDER BY id", d.Event, d.Role)
	if err != nil {
		return nil, nil, err
	}
	entries, err := pgx.CollectRows(rows, pgx.RowToStructByPos[row])
	if err != nil {
		return nil, nil, err
	}
	rows, err = tx.Query(ctx, `SELECT id::text,target,kind,
		CASE WHEN $2 AND kind IN ('attachment','attachment-file') THEN attachment_metadata ELSE data END,
		base FROM operations WHERE event=$1 AND outcome='Konflikt' ORDER BY recorded_at`, d.Event, files != withFiles)
	if err != nil {
		return nil, nil, err
	}
	conflicts, err := pgx.CollectRows(rows, pgx.RowToStructByPos[clash])
	if err != nil {
		return nil, nil, err
	}
	for i := range entries {
		projectData(&entries[i].Data, entries[i].Kind, d)
	}
	for i := range conflicts {
		projectData(&conflicts[i].Data, conflicts[i].Kind, d)
	}
	return entries, conflicts, nil
}

// unsealedDevices counts the offline devices of a workspace still entering.
func unsealedDevices(ctx context.Context, tx pgx.Tx, event string) (int, error) {
	var pending int
	err := tx.QueryRow(ctx, "SELECT count(*) FROM devices WHERE event=$1 AND NOT online_actor AND NOT sealed", event).Scan(&pending)
	return pending, err
}

// closeWorkspace checks a workspace as its closing page does and closes it,
// with the note for the closing report; action names the closing in the audit.
func closeWorkspace(ctx context.Context, tx pgx.Tx, d *device, entries []row, pending, conflicts int, note, action string) error {
	if !keepsBooks(d.Role) {
		return problem{403, "Write access is required to close this workspace."}
	}
	if pending != 0 || conflicts > 0 || d.Closed {
		return fail("All devices must be sealed, the event must be open, and all discrepancies must be resolved.")
	}
	if err := validateSettlement(entries); err != nil {
		return fail(err.Error())
	}
	if err := checkOpenPayments(entries); err != nil {
		return err
	}
	if err := validateCarry(ctx, tx, d.Event, entries); err != nil {
		return err
	}
	if err := eventBalance(ctx, tx, *d, entries); err != nil {
		return err
	}
	_, err := tx.Exec(ctx, "INSERT INTO event_closures(event,version,snapshot,reviewer,account_mode,note) SELECT $1,coalesce(max(version),0)+1,$2,$3,$4,NULLIF($5,'') FROM event_closures WHERE event=$1", d.Event, closureEvidence(entries), d.User, d.Accounts, note)
	if err != nil {
		return err
	}
	_, err = tx.Exec(ctx, "UPDATE events SET closed=true WHERE id=$1", d.Event)
	if err != nil {
		return err
	}
	d.Closed = true
	return audit(ctx, tx, d.Event, d.User, action, d.Event)
}
