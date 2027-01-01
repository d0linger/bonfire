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
	"maps"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unicode"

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

// donorKey: one line of the lookup's result, with the name and date of birth
// it was looked up for (ISO date).
type donorKey struct{ Kontakt, VBPK, Geburtsdatum, Vorname, Nachname string }

var vbpkShape = regexp.MustCompile(`^[A-Za-z0-9+/]{168}[A-Za-z0-9+/=]{4}$`)

// validVBPK: 172 characters of canonical standard base64 holding the 128
// bytes a 1024-bit key's ciphertext has.
func validVBPK(v string) bool {
	if !vbpkShape.MatchString(v) {
		return false
	}
	raw, err := base64.StdEncoding.Strict().DecodeString(v)
	return err == nil && len(raw) == 128
}

// importDonorKeys stores the identifiers of a register lookup's result on the
// contacts its lines name. A contact keeps an identifier it already has, and
// one whose name or date of birth changed since the lookup gets none: the
// result may belong to the person it named before.
func importDonorKeys(ctx context.Context, tx pgx.Tx, d device, keys []donorKey) (any, error) {
	if len(keys) == 0 || len(keys) > 10000 {
		return nil, fail("The file names no identifier.")
	}
	stored, changed := 0, 0
	// The contacts are locked as a batch of saves and a merge lock them,
	// before any row, so none of them waits on another in a circle.
	keys = slices.Clone(keys)
	slices.SortStableFunc(keys, func(a, b donorKey) int { return strings.Compare(a.Kontakt, b.Kontakt) })
	contacts := make([]string, 0, len(keys))
	for _, k := range keys {
		contacts = append(contacts, k.Kontakt)
	}
	if err := lockContacts(ctx, tx, contacts...); err != nil {
		return nil, err
	}
	for _, k := range keys {
		if !key.MatchString(k.Kontakt) || !validVBPK(k.VBPK) || !date(k.Geburtsdatum) {
			return nil, fail("The file holds an invalid line. Read the result file of the register lookup as it was returned.")
		}
		var outcome string
		// The lookup file names a person by family and given name, spaces
		// and separators collapsed as the page writes them.
		same := func(field, param string) string { return namesMatch("data->'Fields'->>'"+field+"'", param) }
		err := tx.QueryRow(ctx, `WITH c AS (SELECT id,CASE WHEN `+same("given", "$4")+` AND `+same("family", "$5")+` THEN data->'Fields'->>'birth' END AS birth,
				coalesce(data->'Fields'->>'vbpk','') AS vbpk FROM directory WHERE id=$1 FOR UPDATE),
			u AS (UPDATE directory SET revision=revision+1,
				data=jsonb_set(data,'{Fields}',coalesce(data->'Fields','{}'::jsonb)||jsonb_build_object('vbpk',$2::text))
				WHERE id=(SELECT id FROM c WHERE vbpk='' AND birth=$3) RETURNING id)
			SELECT CASE WHEN EXISTS(SELECT FROM u) THEN 'stored' WHEN EXISTS(SELECT FROM c WHERE vbpk='' AND birth IS DISTINCT FROM $3) THEN 'changed' ELSE 'kept' END`,
			k.Kontakt, k.VBPK, k.Geburtsdatum, k.Vorname, k.Nachname).Scan(&outcome)
		if err != nil {
			return nil, err
		}
		switch outcome {
		case "stored":
			stored++
		case "changed":
			changed++
		}
	}
	if err := audit(ctx, tx, d.Event, d.User, "Spender-Kennzeichen eingelesen", strconv.Itoa(stored)); err != nil {
		return nil, err
	}
	return map[string]int{"stored": stored, "changed": changed}, tx.Commit(ctx)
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
	if !taxPeriodAllowed(q.Period, viennaYear) {
		return nil, fail("The tax office takes the donations of a past calendar year from 2017 on. Use the year as reporting period.")
	}
	if status != "Exportiert" {
		return nil, fail("Approve the export first.")
	}
	var snapshot donationSnapshot
	if err := json.Unmarshal(raw, &snapshot); err != nil || snapshot.Format != "BONFIRE-Spendenpruefung/2" {
		return nil, fail("This review run predates the identifiers. Start a correction run.")
	}
	// One total per donor of the year the review run holds: a donation's
	// own year, or the one the bookkeeper gave it for a payment booked later.
	// A donation without an identifier waits for the register lookup and is
	// counted.
	// The donations without an identifier are kept too: a merge may have
	// moved one from the contact an earlier run reported it for.
	byKey, missing, waitingGifts := map[string]int64{}, map[string]bool{}, []string{}
	for _, line := range snapshot.Spenden {
		if line.Person.VBPK == "" {
			missing[line.Kontakt] = true
			waitingGifts = append(waitingGifts, line.ArbeitsbereichID+"/"+line.Vorgang)
			continue
		}
		byKey[line.Person.VBPK] += line.BetragCent
	}
	// The register answers each lookup with another encrypted value, so one
	// person entered as two contacts goes in twice. FinanzOnline takes one
	// total per person and rejects the other record as held under another
	// reference, which its protocol says; two people of one name and date of
	// birth are both reported. The page says so when it hands out the file.
	twice := sameDonorTwice(snapshot.Spenden)
	// A year reported through the federation's sheet, or another way, stays
	// with it: the tax office holds those records under the federation's
	// references, which a file from here can neither change nor cancel, so
	// it would report every donor a second time.
	var elsewhere bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT FROM donation_reports r WHERE r.period=$1
		AND EXISTS(SELECT FROM donation_report_steps s WHERE s.report=r.id AND s.status='Übermittelt') AND `+sentFileOf("r.id")+` IS NULL)`,
		q.Period).Scan(&elsewhere); err != nil {
		return nil, err
	}
	if elsewhere {
		return nil, fail("This year was reported with the federation sheet. Correct it with the federation sheet (Excel) too.")
	}
	if err := assignmentRests(ctx, tx, d.Event, q.Period); err != nil {
		return nil, err
	}
	sent, _, err := transmittedTotals(ctx, tx, q.Period, q.Report)
	if err != nil {
		return nil, err
	}
	if err = reportedWithoutDonor(ctx, tx, q.Period, q.Report, sent, snapshot); err != nil {
		return nil, err
	}
	// A contact reported with an identifier whose identifier is gone now,
	// after a change of name or date of birth, would be cancelled or lowered
	// by this file: its new lookup comes first. Merged contacts that shared
	// one identifier are each checked, in every transmitted run of the year,
	// since a rejected cancellation leaves a donor the last run left out.
	// A donation left out for incomplete donor details, such as a cleared
	// date of birth, names its contact too.
	// An anonymous donation or one with an amount to check says nothing
	// about the donor's identity.
	// A contact whose other donations carry its identifier is not missing it.
	keyed := map[string]bool{}
	for _, line := range snapshot.Spenden {
		if line.Person.VBPK != "" {
			keyed[line.Kontakt] = true
		}
	}
	for _, x := range snapshot.Ausgeschlossen {
		if x.Grund == incompleteDonor && x.Kontakt != "" && !keyed[x.Kontakt] {
			missing[x.Kontakt] = true
			waitingGifts = append(waitingGifts, x.ArbeitsbereichID+"/"+x.Vorgang)
		}
	}
	// Only a total the tax office holds now can be lost: a donor whose
	// records were all rejected holds nothing back.
	accepted := make([]string, 0, len(sent))
	for ref, cents := range sent {
		if cents != 0 {
			accepted = append(accepted, ref)
		}
	}
	if len(missing) > 0 && len(accepted) > 0 {
		var waiting bool
		err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT FROM donation_reports r, jsonb_array_elements(convert_from(r.payload,'UTF8')::jsonb->'Spenden') l
			WHERE r.period=$1 AND r.id<>$2::uuid AND `+sentFileOf("r.id")+` IS NOT NULL
			AND coalesce(l->'Person'->>'VBPK','')<>'' AND (l->>'Kontakt'=ANY($3) OR l->>'ArbeitsbereichID'||'/'||(l->>'Vorgang')=ANY($5))
			AND EXISTS(SELECT FROM donation_refs f WHERE f.period=$1 AND f.refnr=ANY($4)
				AND f.donor=encode(sha256(convert_to(l->'Person'->>'VBPK','UTF8')),'hex')))`,
			q.Period, q.Report, slices.Collect(maps.Keys(missing)), accepted, waitingGifts).Scan(&waiting)
		if err != nil {
			return nil, err
		}
		if waiting {
			return nil, fail("A donor reported before has no identifier now, after a change of name or date of birth. Read the register lookup for them in, then start a correction run.")
		}
	}
	// The run holds the identifiers of its approval. One cleared or replaced
	// since, after a correction of the donor, is no longer the person's.
	var contacts, vbpks []string
	for _, line := range snapshot.Spenden {
		if line.Person.VBPK != "" {
			contacts, vbpks = append(contacts, line.Kontakt), append(vbpks, line.Person.VBPK)
		}
	}
	// Every donation the run holds is still as it was approved: reported or
	// left out for the same reason, by the same donor, with the same amount
	// and identifier. The run is compared with a snapshot built now by the
	// same rules (donationsChanged).
	//
	// The donations stay as read until the file is recorded: every write that
	// changes one of the period, an assignment of its donor, a closing or a
	// reopening, takes the period's lock this request holds (lockBatchPeriods).
	// Their donors' details may still change, so every contact the comparison
	// reads is held: the run's donors, a donor left out for incomplete details,
	// the current donors and each contact their merges pass. They are locked in
	// one statement, in the order every contact path takes them, and the
	// snapshot is read again; a donor that appears only then asks to build the
	// file again.
	held := slices.Clone(contacts)
	for _, x := range snapshot.Ausgeschlossen {
		if x.Kontakt != "" {
			held = append(held, x.Kontakt)
		}
	}
	_, named, err := donationsChanged(ctx, tx, d.Event, q.Period, snapshot)
	if err != nil {
		return nil, err
	}
	held = append(held, named...)
	if err = lockContacts(ctx, tx, held...); err != nil {
		return nil, err
	}
	if _, err = tx.Exec(ctx, `SELECT FROM directory WHERE id=ANY($1) ORDER BY id FOR SHARE`, held); err != nil {
		return nil, err
	}
	var replaced bool
	if err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT FROM unnest($1::text[],$2::text[]) x(contact,vbpk)
		WHERE NOT EXISTS(SELECT FROM directory d WHERE d.id=x.contact AND d.data->'Fields'->>'vbpk'=x.vbpk))`, contacts, vbpks).Scan(&replaced); err != nil {
		return nil, err
	}
	if replaced {
		return nil, fail("A donor's identifier changed after this review run was approved. Start a correction run and approve its export.")
	}
	changed, named, err := donationsChanged(ctx, tx, d.Event, q.Period, snapshot)
	if err != nil {
		return nil, err
	}
	isHeld := map[string]bool{}
	for _, c := range held {
		isHeld[c] = true
	}
	for _, c := range named {
		if !isHeld[c] {
			return nil, problem{409, "The donors changed while the file was being built. Build it again."}
		}
	}
	if changed {
		return nil, fail("A donation or its donor changed after this review run was approved. Start a correction run and approve its export.")
	}
	if len(byKey) == 0 && len(sent) == 0 {
		return nil, fail("No donor of this review run has an identifier. Read the result of the register lookup, then start a correction run and approve its export.")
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
	records := taxRecords(totals, sent, keys)
	if len(records) == 0 {
		return nil, fail("The tax office already has these totals; there is nothing to transmit.")
	}
	if len(records) > 10000 {
		// A year beyond that is reported through the federation's sheet,
		// which the fire brigade federation transmits on its behalf.
		return nil, fail("The file takes at most 10,000 donors. Report this year with the federation sheet (Excel) instead.")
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
	base, err := json.Marshal(sent)
	if err != nil {
		return nil, err
	}
	state, err := json.Marshal(totals)
	if err != nil {
		return nil, err
	}
	if _, err = tx.Exec(ctx, `INSERT INTO donation_transmissions(message_ref,report,base,state,file,actor,created_at) VALUES($1,$2,$3,$4,$5,$6,clock_timestamp())`,
		file.Spec.MessageRefID, q.Report, base, state, body, d.User); err != nil {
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
		"E": count["E"], "A": count["A"], "S": count["S"], "OhneKennzeichen": len(missing), "GleicherSpender": twice}, tx.Commit(ctx)
}

// sentFileOf: the file a review run's latest transmission names, NULL when
// the run was not transmitted or went another way than FinanzOnline.
func sentFileOf(run string) string {
	return "(SELECT s.message_ref FROM donation_report_steps s WHERE s.report=" + run + " AND s.status='Übermittelt' ORDER BY s.seq DESC LIMIT 1)"
}

// transmittedTotals: what the tax office holds for the year. It is the state
// of the file the last run transmitted to FinanzOnline names, its protocol's
// rejections taken back, so a correction waits until that protocol has been
// read. A run that went through the federation's sheet names no file and
// changes nothing here.
// assignmentRests refuses a step that fixes what a review run of the cashbook
// event holds for a period (a general cashbook's holds every workspace's)
// while a donor assigned to one of those donations rests: its workspace is open
// again, and the assignment still names the donation as it stands. The review
// reads the booking alone then, a passing state that could lower or cancel
// what was reported. A booking corrected there (a new revision) ends the
// assignment. Reopening takes this period's lock (lockWorkspacePeriods), which
// every caller holds until it commits.
func assignmentRests(ctx context.Context, tx pgx.Tx, event, period string) error {
	var workspace string
	err := tx.QueryRow(ctx, `SELECT w.name FROM entries e JOIN events w ON w.id=e.event AND NOT w.closed
		JOIN entries l ON l.kind='donor-link' AND l.data->>'Reference'=e.id AND l.data->'Fields'->>'workspace'=w.id::text
			AND l.data->'Fields'->>'revision'=e.revision::text AND coalesce(l.data->>'Contact','')<>''
		JOIN events g ON g.id=l.event AND g.general_ledger
		WHERE e.kind='donation' AND `+strings.ReplaceAll(donationPeriodSQL, "$3", "$2")+`=$1
		AND (e.event=$3 OR (SELECT general_ledger FROM events WHERE id=$3)) ORDER BY w.name LIMIT 1`,
		period, trimWhitespace, event).Scan(&workspace)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	return fail("A donor assignment rests while the workspace of its donation is open. Close it again, or name the donor in its booking, then start a correction run. Workspace: " + workspace)
}

// reportedWithoutDonor refuses a file in which a donation has no donor now,
// its booking naming none (for example after a correction of its workspace
// ended its assignment), while the tax office holds the total a file from
// here reported it in. The file would lower or cancel that total by an
// omission nobody chose: the donor is assigned again, or the donation marked
// anonymous to withdraw it. A donation counts as reported when any file
// transmitted for the year carried it under an identifier whose reference
// the tax office still holds (sent, after its protocols).
func reportedWithoutDonor(ctx context.Context, tx pgx.Tx, period, report string, sent map[string]int64, now donationSnapshot) error {
	bare := map[[2]string]bool{}
	for _, x := range now.Ausgeschlossen {
		if x.Grund == incompleteDonor && x.Kontakt == "" {
			bare[[2]string{x.ArbeitsbereichID, x.Vorgang}] = true
		}
	}
	if len(bare) == 0 || len(sent) == 0 {
		return nil
	}
	rows, err := tx.Query(ctx, `SELECT payload FROM donation_reports r WHERE r.period=$1 AND r.id<>$2 AND `+sentFileOf("r.id")+` IS NOT NULL`, period, report)
	if err != nil {
		return err
	}
	var hit []donationLine
	for rows.Next() {
		var payload []byte
		var run donationSnapshot
		if err = rows.Scan(&payload); err != nil {
			rows.Close()
			return err
		}
		if err = json.Unmarshal(payload, &run); err != nil {
			rows.Close()
			return err
		}
		for _, line := range run.Spenden {
			if line.Person.VBPK != "" && bare[[2]string{line.ArbeitsbereichID, line.Vorgang}] {
				hit = append(hit, line)
			}
		}
	}
	rows.Close()
	if err = rows.Err(); err != nil {
		return err
	}
	for _, line := range hit {
		digest := sha256.Sum256([]byte(line.Person.VBPK))
		var ref string
		err = tx.QueryRow(ctx, "SELECT refnr FROM donation_refs WHERE period=$1 AND donor=$2", period, hex.EncodeToString(digest[:])).Scan(&ref)
		if errors.Is(err, pgx.ErrNoRows) {
			continue
		}
		if err != nil {
			return err
		}
		// Only a total the tax office holds now can be lowered, as above.
		if sent[ref] != 0 {
			return fail("A donation reported before has no donor now. Assign its donor again, or mark it anonymous to withdraw it, then start a correction run. Donation: " + line.Datum + ", " + line.Arbeitsbereich)
		}
	}
	return nil
}

func transmittedTotals(ctx context.Context, tx pgx.Tx, period, report string) (map[string]int64, string, error) {
	sent := map[string]int64{}
	var last *string
	err := tx.QueryRow(ctx, `SELECT r.id::text FROM donation_reports r
		WHERE r.period=$1 AND r.id<>$2 AND `+sentFileOf("r.id")+` IS NOT NULL
		ORDER BY (SELECT max(s.seq) FROM donation_report_steps s WHERE s.report=r.id AND s.status='Übermittelt') DESC LIMIT 1`,
		period, report).Scan(&last)
	if errors.Is(err, pgx.ErrNoRows) {
		return sent, "", nil
	}
	if err != nil {
		return nil, "", err
	}
	var state []byte
	err = tx.QueryRow(ctx, `SELECT state FROM donation_transmissions WHERE message_ref=`+sentFileOf("$1::uuid")+` AND protocol_at IS NOT NULL`, *last).Scan(&state)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, "", fail("Read FinanzOnline's protocol of the file last transmitted for this year first; the correction builds on what it accepted.")
	}
	if err != nil {
		return nil, "", err
	}
	return sent, *last, json.Unmarshal(state, &sent)
}

// taxProtocol: the answer FinanzOnline gives to a file. Info is OK, TWOK
// (some records rejected) or NOK (the file rejected).
type taxProtocol struct {
	XMLName xml.Name
	Spec    struct {
		MessageRefID string `xml:"MessageRefId"`
		// Uebermittlung: T for a test transmission, P for a real one.
		Uebermittlung string `xml:"Uebermittlung"`
		Info          string `xml:"Info"`
	} `xml:"MessageSpec"`
	Errors []struct {
		RefNr string   `xml:"RefNr"`
		Codes []string `xml:"Error>Code"`
	} `xml:"SonderausgabenError"`
}

// alreadyHeld: FinanzOnline's code for a first transmission of a donor it
// holds already under another reference number, such as a second contact of
// one person with another identifier.
const alreadyHeld = "ERR-U-008"

// taxPeriodAllowed: FinanzOnline takes the donations of a past calendar
// year from 2017 on, the year in which the reporting began.
func taxPeriodAllowed(period string, viennaYear int) bool {
	year, err := strconv.Atoi(period)
	return err == nil && taxYear.MatchString(period) && year >= 2017 && year < viennaYear
}

// sameDonorTwice: two lines of one person, by the names as namesMatch reads
// them and the date of birth, carry different identifiers.
func sameDonorTwice(lines []donationLine) bool {
	norm := func(x string) string {
		return strings.ToLower(strings.Join(strings.FieldsFunc(x, func(r rune) bool {
			return r == ';' || r == '\u00a0' || r == '\ufeff' || unicode.IsSpace(r)
		}), " "))
	}
	seen := map[string]string{}
	for _, line := range lines {
		if line.Person.VBPK == "" {
			continue
		}
		who := norm(line.Person.Vorname) + "\x00" + norm(line.Person.Nachname) + "\x00" + line.Person.Geburtsdatum
		if key, ok := seen[who]; ok && key != line.Person.VBPK {
			return true
		}
		seen[who] = line.Person.VBPK
	}
	return false
}

// namesMatch compares two names as the register lookup file writes them:
// separators and runs of spaces as one space, trimmed, case ignored.
func namesMatch(column, param string) string {
	norm := func(x string) string {
		// A no-break space, which a name may hold, reads as a space too.
		return "lower(btrim(regexp_replace(coalesce(" + x + ",''),'[;[:space:]\u00a0\ufeff]+',' ','g')))"
	}
	return norm(column) + "=" + norm(param)
}

// readTaxProtocol reads FinanzOnline's protocol of a file built here: the
// records it rejected count as not sent, so the next file compares the
// current totals with those the tax office last accepted.
func readTaxProtocol(ctx context.Context, tx pgx.Tx, d device, text string) (any, error) {
	var protocol taxProtocol
	if len(text) > 8<<20 || xml.Unmarshal([]byte(text), &protocol) != nil || protocol.XMLName.Local != "SonderausgabenResponse" || protocol.Spec.MessageRefID == "" ||
		!slices.Contains([]string{"OK", "TWOK", "NOK"}, protocol.Spec.Info) {
		return nil, fail("This is not a protocol of FinanzOnline for donation data.")
	}
	if protocol.Spec.Uebermittlung != "P" {
		return nil, fail("This is the protocol of a test transmission; it changes nothing the tax office holds.")
	}
	// Protocols of one review run are read one after the other, under a lock
	// of the run, so the check for another read protocol below sees any that
	// committed meanwhile.
	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtextextended('donation-protocol:'||coalesce((SELECT report::text FROM donation_transmissions WHERE message_ref=$1),''),0))`,
		protocol.Spec.MessageRefID); err != nil {
		return nil, err
	}
	var base, state, sentFile []byte
	var read bool
	// Only a file of this workspace's runs: its steps are recorded under the
	// same workspace lock, so a transmission recorded meanwhile with another
	// file waits for this import, or this import for it.
	err := tx.QueryRow(ctx, `SELECT t.base,t.state,t.file,t.protocol_at IS NOT NULL FROM donation_transmissions t
		JOIN donation_reports r ON r.id=t.report WHERE t.message_ref=$1 AND r.event=$2 FOR UPDATE OF t`,
		protocol.Spec.MessageRefID, d.Event).Scan(&base, &state, &sentFile, &read)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, fail("No file built here has this MessageRefId.")
	}
	if err != nil {
		return nil, err
	}
	if read {
		return nil, fail("The protocol of this file has been read already.")
	}
	// One file of a review run is transmitted: the one its transmission
	// names. A second upload of the same records is rejected as a duplicate,
	// and its protocol would undo what the first one's accepted.
	var transmitted bool
	if err = tx.QueryRow(ctx, `SELECT coalesce(`+sentFileOf("t.report")+`=$1,false) FROM donation_transmissions t WHERE t.message_ref=$1`,
		protocol.Spec.MessageRefID).Scan(&transmitted); err != nil {
		return nil, err
	}
	if !transmitted {
		return nil, fail("Record the transmission of this review run with this file first, then read its protocol.")
	}
	// A file built before another run of the year was transmitted holds an
	// older baseline: what it reports cannot be taken as the tax office's.
	var stale bool
	if err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT FROM donation_report_steps s JOIN donation_reports o ON o.id=s.report
		JOIN donation_transmissions t ON t.message_ref=$1 JOIN donation_reports r ON r.id=t.report
		WHERE o.period=r.period AND o.id<>r.id AND s.status='Übermittelt' AND s.message_ref IS NOT NULL AND s.at>t.created_at)`, protocol.Spec.MessageRefID).Scan(&stale); err != nil {
		return nil, err
	}
	if stale {
		return nil, fail("This file was built before another review run of this year was transmitted, so its records rest on an older state. Build the file again, transmit that one and read its protocol.")
	}
	before, after := map[string]int64{}, map[string]int64{}
	if err = json.Unmarshal(base, &before); err != nil {
		return nil, err
	}
	if err = json.Unmarshal(state, &after); err != nil {
		return nil, err
	}
	// A protocol names only records of its own file.
	var uploaded taxFile
	if err = xml.Unmarshal(sentFile, &uploaded); err != nil {
		return nil, err
	}
	inFile := map[string]bool{}
	for _, r := range uploaded.Records {
		inFile[r.RefNr] = true
	}
	for _, e := range protocol.Errors {
		if !inFile[e.RefNr] {
			return nil, fail("This is not a protocol of FinanzOnline for donation data.")
		}
	}
	// A fully accepted file names nothing rejected.
	if protocol.Spec.Info == "OK" && len(protocol.Errors) > 0 {
		return nil, fail("This protocol reports every record accepted but names rejected ones. Read the complete protocol of FinanzOnline.")
	}
	// A partly accepted file names what was rejected.
	if protocol.Spec.Info == "TWOK" && len(protocol.Errors) == 0 {
		return nil, fail("This protocol reports rejected records but names none. Read the complete protocol of FinanzOnline.")
	}
	rejected := 0
	if protocol.Spec.Info == "NOK" {
		after, rejected = before, -1
	}
	// A record may be named with several errors; it counts once. One whose
	// donor is held under another reference, by any of its errors, is
	// rejected like the others: the tax office holds nothing under this one.
	counted := map[string]bool{}
	heldElsewhere := map[string]bool{}
	for _, e := range protocol.Errors {
		if slices.Contains(e.Codes, alreadyHeld) {
			heldElsewhere[e.RefNr] = true
		}
	}
	elsewhere := 0
	for _, e := range protocol.Errors {
		if protocol.Spec.Info == "NOK" {
			break
		}
		if counted[e.RefNr] {
			continue
		}
		counted[e.RefNr] = true
		rejected++
		if heldElsewhere[e.RefNr] {
			elsewhere++
		}
		if cents, ok := before[e.RefNr]; ok {
			after[e.RefNr] = cents
		} else {
			delete(after, e.RefNr)
		}
	}
	if state, err = json.Marshal(after); err != nil {
		return nil, err
	}
	if _, err = tx.Exec(ctx, `UPDATE donation_transmissions SET state=$2,protocol=$3,protocol_at=now() WHERE message_ref=$1`,
		protocol.Spec.MessageRefID, state, []byte(text)); err != nil {
		return nil, err
	}
	if err = audit(ctx, tx, d.Event, d.User, "FinanzOnline-Protokoll eingelesen · "+protocol.Spec.Info, protocol.Spec.MessageRefID); err != nil {
		return nil, err
	}
	return map[string]any{"Info": protocol.Spec.Info, "Abgewiesen": rejected, "AndereReferenz": elsewhere}, tx.Commit(ctx)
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
		SELECT $1,$2,$1||'-'||lpad((count(*)+1)::text,greatest(5,length((count(*)+1)::text)),'0') FROM donation_refs WHERE period=$1 RETURNING refnr`, period, donor).Scan(&ref)
	return ref, err
}

// organizationTaxNumber is the 9-digit tax number of the organization profile,
// or none.
func organizationTaxNumber(ctx context.Context, tx pgx.Tx) (string, error) {
	var number *string
	err := tx.QueryRow(ctx, `SELECT p.data->'Fields'->>'taxNumber'`+profileRows).Scan(&number)
	if errors.Is(err, pgx.ErrNoRows) || err == nil && (number == nil || strings.TrimSpace(*number) == "") {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	// A number entered must be one: without any, the file goes without it.
	if !taxNumber.MatchString(strings.TrimSpace(*number)) {
		return "", fail("The tax number in the organization profile must have 9 digits, or stay empty.")
	}
	return strings.TrimSpace(*number), nil
}

// donationsChanged tells whether a donation the approved snapshot holds is
// reported or left out otherwise now, or by another donor: an exclusion's
// reason, the donor a line or an exclusion for incomplete details names, and
// the identifier and amount a line was reported with.
// A donor merged into another counts as the contact kept. A donation that
// left the period has changed; one added since is a matter of the next run.
func donationsChanged(ctx context.Context, tx pgx.Tx, event, period string, approved donationSnapshot) (bool, []string, error) {
	raw, _, err := donationSnapshotBytes(ctx, tx, event, period, false)
	if err != nil {
		return false, nil, err
	}
	var current donationSnapshot
	if err = json.Unmarshal(raw, &current); err != nil {
		return false, nil, err
	}
	type state struct {
		Grund, Kontakt, VBPK string
		Cent                 int64
	}
	index := func(s donationSnapshot) map[[2]string]state {
		out := map[[2]string]state{}
		for _, line := range s.Spenden {
			out[[2]string{line.ArbeitsbereichID, line.Vorgang}] = state{"", line.Kontakt, line.Person.VBPK, line.BetragCent}
		}
		for _, x := range s.Ausgeschlossen {
			out[[2]string{x.ArbeitsbereichID, x.Vorgang}] = state{x.Grund, x.Kontakt, "", 0}
		}
		return out
	}
	before, after := index(approved), index(current)
	// Only the donations the run holds are compared, so only their donors,
	// then and now, are read: one added since does not concern this file.
	contacts := []string{}
	for key, was := range before {
		if was.Kontakt != "" {
			contacts = append(contacts, was.Kontakt)
		}
		if now := after[key]; now.Kontakt != "" {
			contacts = append(contacts, now.Kontakt)
		}
	}
	// Each contact's last successor through the merges the server recorded
	// (contact_merge_links), never through a link a contact carries: a merge
	// from before those were recorded counts as another donor. A link counts
	// only while its duplicate is still archived; restored, it is a donor of
	// its own again. A chain that comes back to a contact it passed ends there.
	rows, err := tx.Query(ctx, `WITH RECURSIVE chain(start,id,depth,seen) AS (
			SELECT DISTINCT x,x,0,ARRAY[x] FROM unnest($1::text[]) x
			UNION ALL SELECT c.start,l.kept,c.depth+1,c.seen||l.kept
			FROM chain c JOIN contact_merge_links l ON l.duplicate=c.id
			JOIN directory d ON d.id=l.duplicate AND coalesce((d.data->>'Retired')::boolean,false)
			WHERE NOT l.kept=ANY(c.seen))
		SELECT start,id,depth FROM chain`, contacts)
	if err != nil {
		return false, nil, err
	}
	// Every contact the comparison reads: the donors and their successors.
	kept, deepest, named := map[string]string{}, map[string]int{}, map[string]bool{}
	for rows.Next() {
		var start, id string
		var depth int
		if err = rows.Scan(&start, &id, &depth); err != nil {
			rows.Close()
			return false, nil, err
		}
		named[id] = true
		if d, ok := deepest[start]; !ok || depth > d {
			deepest[start], kept[start] = depth, id
		}
	}
	rows.Close()
	if err = rows.Err(); err != nil {
		return false, nil, err
	}
	person := func(c string) string {
		if k, ok := kept[c]; ok {
			return k
		}
		return c
	}
	for key, was := range before {
		now, ok := after[key]
		// A donation that left the period, by its date, its reporting year or
		// its removal, changed too. A merge keeps the person, not the
		// identifier the run reported.
		// The identifier counts on its own: one gained since makes a donation
		// reportable that the run did not report.
		if !ok || now.Grund != was.Grund || now.Cent != was.Cent || person(now.Kontakt) != person(was.Kontakt) || now.VBPK != was.VBPK {
			return true, slices.Collect(maps.Keys(named)), nil
		}
	}
	return false, slices.Collect(maps.Keys(named)), nil
}
