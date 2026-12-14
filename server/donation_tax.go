package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strconv"

	"github.com/jackc/pgx/v5"
)

// Donation data for the tax office. A recipient of deductible donations
// reports each donor's yearly total to FinanzOnline by the end of February of
// the following year, naming the donor by the encrypted sector-specific
// identifier for tax (vbPK SA) that the central register returns for name and
// date of birth. BONFIRE builds the file from an approved review run of the
// general cashbook; the brigade uploads it, and BONFIRE never holds the
// FinanzOnline sign-in.
//
// The identifiers come back from the register lookup, whose file the page
// builds and reads. They are kept in the contact's field "vbpk", which only an
// account with donor access sees and only the import below sets.

type donorKey struct{ Kontakt, VBPK string }

// validVBPK: 172 characters of standard base64.
func validVBPK(v string) bool {
	if len(v) != 172 {
		return false
	}
	_, err := base64.StdEncoding.DecodeString(v)
	return err == nil
}

// importDonorKeys stores the identifiers of a register lookup's result on the
// contacts its lines name. A contact keeps an identifier it already has.
func importDonorKeys(ctx context.Context, tx pgx.Tx, d device, keys []donorKey) (any, error) {
	if len(keys) == 0 || len(keys) > 10000 {
		return nil, fail("The file names no identifier.")
	}
	stored := 0
	for _, k := range keys {
		if !key.MatchString(k.Kontakt) || !validVBPK(k.VBPK) {
			return nil, fail("The file holds an invalid line. Read the result file of the register lookup as it was returned.")
		}
		tag, err := tx.Exec(ctx, `UPDATE directory SET revision=revision+1,
			data=jsonb_set(data,'{Fields}',coalesce(data->'Fields','{}'::jsonb)||jsonb_build_object('vbpk',$2::text))
			WHERE id=$1 AND coalesce(data->'Fields'->>'vbpk','')=''`, k.Kontakt, k.VBPK)
		if err != nil {
			return nil, err
		}
		stored += int(tag.RowsAffected())
	}
	if err := audit(ctx, tx, d.Event, d.User, "Spender-Kennzeichen eingelesen", strconv.Itoa(stored)); err != nil {
		return nil, err
	}
	return map[string]int{"stored": stored}, tx.Commit(ctx)
}

type taxFile struct {
	XMLName xml.Name    `xml:"https://finanzonline.bmf.gv.at/fon/ws/uebermittlungSonderausgaben SonderausgabenUebermittlung"`
	Info    *taxInfo    `xml:"Info_Daten,omitempty"`
	Spec    taxSpec     `xml:"MessageSpec"`
	Records []taxRecord `xml:"Sonderausgaben"`
}
type taxInfo struct {
	Participant  string `xml:"Fastnr_Fon_Tn"`
	Organization string `xml:"Fastnr_Org"`
}
type taxSpec struct {
	MessageRefID string `xml:"MessageRefId"`
	Timestamp    string `xml:"Timestamp"`
	Kind         string `xml:"Uebermittlungsart"`
	Period       string `xml:"Zeitraum"`
}
type taxRecord struct {
	Type   string `xml:"Uebermittlungs_Typ,attr"`
	RefNr  string `xml:"RefNr"`
	Amount string `xml:"Betrag,omitempty"`
	VBPK   string `xml:"vbPK,omitempty"`
}

var (
	taxYear   = regexp.MustCompile(`^[2-9][0-9]{3}$`)
	taxNumber = regexp.MustCompile(`^[0-9]{9}$`)
)

// The highest amount the file takes per donor: 999 999.99 euros.
const taxAmountLimit = 99999999

// taxRecords compares the donors' totals with what was last transmitted for
// the year: a new donor is sent first (E), a changed total as a change (A), a
// donor no longer in the data is cancelled (S). keys gives each reference's
// identifier, which only a first transmission carries.
func taxRecords(totals, sent map[string]int64, keys map[string]string) []taxRecord {
	out := []taxRecord{}
	refs := make([]string, 0, len(totals)+len(sent))
	for ref := range totals {
		refs = append(refs, ref)
	}
	for ref := range sent {
		if _, ok := totals[ref]; !ok {
			refs = append(refs, ref)
		}
	}
	slices.Sort(refs)
	for _, ref := range refs {
		now, current := totals[ref]
		before, known := sent[ref]
		switch {
		case current && !known:
			out = append(out, taxRecord{"E", ref, euros(now), keys[ref]})
		case current && now != before:
			out = append(out, taxRecord{"A", ref, euros(now), ""})
		case !current:
			out = append(out, taxRecord{"S", ref, "", ""})
		}
	}
	return out
}

func euros(cents int64) string { return fmt.Sprintf("%d.%02d", cents/100, cents%100) }

// taxOfficeFile builds the FinanzOnline file of an exported review run of the
// general cashbook, records it under a new MessageRefId and returns it.
func taxOfficeFile(ctx context.Context, tx pgx.Tx, d device, q donationCommand, raw []byte, status string) (any, error) {
	var general bool
	var viennaYear int
	var stamp string
	if err := tx.QueryRow(ctx, `SELECT general_ledger,extract(year FROM now() AT TIME ZONE 'Europe/Vienna')::int,
		to_char(now() AT TIME ZONE 'Europe/Vienna','YYYY-MM-DD"T"HH24:MI:SS') FROM events WHERE id=$1`, d.Event).Scan(&general, &viennaYear, &stamp); err != nil {
		return nil, err
	}
	if !general {
		return nil, fail("Build the file for the tax office in the general cashbook, which reviews the donations of every workspace.")
	}
	year, _ := strconv.Atoi(q.Period)
	if !taxYear.MatchString(q.Period) || year < 2017 || year >= viennaYear {
		return nil, fail("The tax office takes the donations of a past calendar year from 2017 on. Use the year as reporting period.")
	}
	if status != "Exportiert" {
		return nil, fail("Approve the export first.")
	}
	var snapshot donationSnapshot
	if err := json.Unmarshal(raw, &snapshot); err != nil || snapshot.Format != "BONFIRE-Spendenpruefung/2" {
		return nil, fail("This review run predates the identifiers. Start a correction run.")
	}
	// One total per donor; a donation without an identifier waits for the
	// register lookup and is counted.
	byKey, missing := map[string]int64{}, map[string]bool{}
	for _, line := range snapshot.Spenden {
		if line.Person.VBPK == "" {
			missing[line.Kontakt] = true
			continue
		}
		byKey[line.Person.VBPK] += line.BetragCent
	}
	if len(byKey) == 0 {
		return nil, fail("No donor of this year has an identifier yet. Read the result of the register lookup first.")
	}
	if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock(hashtextextended('donation-refs',0))"); err != nil {
		return nil, err
	}
	totals, keys := map[string]int64{}, map[string]string{}
	for vbpk, cents := range byKey {
		if cents > taxAmountLimit {
			return nil, fail("A donor's yearly total exceeds what the file can carry.")
		}
		ref, err := donorReference(ctx, tx, q.Period, vbpk)
		if err != nil {
			return nil, err
		}
		totals[ref], keys[ref] = cents, vbpk
	}
	sent := map[string]int64{}
	var state []byte
	err := tx.QueryRow(ctx, `SELECT t.state FROM donation_transmissions t JOIN donation_reports r ON r.id=t.report
		WHERE r.period=$1 AND t.report<>$2 AND EXISTS(SELECT FROM donation_report_steps s WHERE s.report=t.report AND s.status IN ('Übermittelt','Bestätigt'))
		ORDER BY t.created_at DESC LIMIT 1`, q.Period, q.Report).Scan(&state)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return nil, err
	}
	if state != nil {
		if err = json.Unmarshal(state, &sent); err != nil {
			return nil, err
		}
	}
	records := taxRecords(totals, sent, keys)
	if len(records) == 0 {
		return nil, fail("The tax office already has these totals; there is nothing to transmit.")
	}
	if len(records) > 10000 {
		return nil, fail("The file takes at most 10,000 donors.")
	}
	id := make([]byte, 16)
	if _, err = rand.Read(id); err != nil {
		return nil, err
	}
	file := taxFile{Spec: taxSpec{hex.EncodeToString(id), stamp, "FF", q.Period}, Records: records}
	if number, err := organizationTaxNumber(ctx, tx); err != nil {
		return nil, err
	} else if number != "" {
		file.Info = &taxInfo{number, number}
	}
	body, err := xml.MarshalIndent(file, "", "  ")
	if err != nil {
		return nil, err
	}
	body = append([]byte(xml.Header), body...)
	if state, err = json.Marshal(totals); err != nil {
		return nil, err
	}
	if _, err = tx.Exec(ctx, `INSERT INTO donation_transmissions(message_ref,report,state,file,actor) VALUES($1,$2,$3,$4,$5)`,
		file.Spec.MessageRefID, q.Report, state, body, d.User); err != nil {
		return nil, err
	}
	if err = audit(ctx, tx, d.Event, d.User, "Spendendaten für das Finanzamt erstellt", file.Spec.MessageRefID); err != nil {
		return nil, err
	}
	count := map[string]int{}
	for _, r := range records {
		count[r.Type]++
	}
	digest := sha256.Sum256(body)
	return map[string]any{"datei": string(body), "sha256": hex.EncodeToString(digest[:]), "MessageRefId": file.Spec.MessageRefID,
		"E": count["E"], "A": count["A"], "S": count["S"], "OhneKennzeichen": len(missing)}, tx.Commit(ctx)
}

// donorReference is the donor's reference number for the year, the same in
// every file: the year and a running number, as "2026-00001".
func donorReference(ctx context.Context, tx pgx.Tx, period, vbpk string) (string, error) {
	digest := sha256.Sum256([]byte(vbpk))
	donor := hex.EncodeToString(digest[:])
	var ref string
	err := tx.QueryRow(ctx, `SELECT refnr FROM donation_refs WHERE period=$1 AND donor=$2`, period, donor).Scan(&ref)
	if err == nil || !errors.Is(err, pgx.ErrNoRows) {
		return ref, err
	}
	err = tx.QueryRow(ctx, `INSERT INTO donation_refs(period,donor,refnr)
		SELECT $1,$2,$1||'-'||lpad((count(*)+1)::text,5,'0') FROM donation_refs WHERE period=$1 RETURNING refnr`, period, donor).Scan(&ref)
	return ref, err
}

// organizationTaxNumber is the 9-digit tax number of the organization profile,
// or none.
func organizationTaxNumber(ctx context.Context, tx pgx.Tx) (string, error) {
	var number *string
	err := tx.QueryRow(ctx, `SELECT p.data->'Fields'->>'taxNumber'`+profileRows).Scan(&number)
	if errors.Is(err, pgx.ErrNoRows) || err == nil && (number == nil || !taxNumber.MatchString(*number)) {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	return *number, nil
}
