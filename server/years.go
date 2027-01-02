package main

import (
	"context"
	"errors"
	"net/http"
	"slices"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

type fiscalYear struct {
	ID, Name, Starts, Ends string
	Closed                 bool
}

// ownCashbookFirst sorts the general cashbooks e of a fiscal year y: the one that came with it, then any other.
const ownCashbookFirst = "EXISTS(SELECT FROM audit a WHERE a.event=e.id AND a.action='Geschäftsjahr angelegt' AND a.subject=y.id::text) DESC,e.id"

func validYearDetails(name, starts, ends string) bool {
	return name != "" && len(name) <= 100 && date(starts) && date(ends) && starts <= ends
}

func yearWriteError(err error) error {
	var dbErr *pgconn.PgError
	if errors.As(err, &dbErr) {
		switch dbErr.Code {
		case "23P01":
			return problem{409, "This period overlaps an existing fiscal year."}
		case "23505":
			return problem{409, "This fiscal year name is already in use."}
		}
	}
	return err
}

func (a *app) years(ctx context.Context, w http.ResponseWriter, r *http.Request) (any, error) {
	user, role, proof, err := a.authenticateDigest(ctx, a.db, r)
	if err != nil {
		return nil, err
	}
	if r.Method == http.MethodGet {
		rows, err := a.db.Query(ctx, `SELECT y.id::text,y.name,y.starts::text,y.ends::text,y.closed FROM fiscal_years y
			WHERE $1 IN ('Admin','Write') OR EXISTS(SELECT 1 FROM events e JOIN event_access g ON g.event=e.id
				WHERE e.fiscal_year=y.id AND g.username=$2) ORDER BY y.starts DESC`, role, user)
		if err != nil {
			return nil, err
		}
		return pgx.CollectRows(rows, pgx.RowToStructByPos[fiscalYear])
	}
	if !keepsBooks(role) {
		return nil, problem{403, "Write access is required."}
	}
	var y fiscalYear
	if err = read(r, &y); err != nil {
		return nil, err
	}
	y.Name = strings.TrimSpace(y.Name)
	y.Closed = false
	if !validYearDetails(y.Name, y.Starts, y.Ends) {
		return nil, fail("Check the fiscal year name and dates.")
	}
	tx, err := a.db.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	user, err = fiscalBookkeeper(ctx, tx, r, proof)
	if err != nil {
		return nil, err
	}
	y.ID = uuid()
	if _, err = tx.Exec(ctx, "INSERT INTO fiscal_years(id,name,starts,ends) VALUES($1,$2,$3,$4)", y.ID, y.Name, y.Starts, y.Ends); err != nil {
		return nil, yearWriteError(err)
	}
	// A year that directly follows another keeps its general cashbook the same way: with or without
	// account assignment, and with the fire brigade accounts it uses.
	var previous string
	var accounts bool
	err = tx.QueryRow(ctx, `SELECT e.id::text,e.accounts FROM fiscal_years y JOIN events e ON e.fiscal_year=y.id AND e.general_ledger
		WHERE y.ends=$1::date-1
		ORDER BY `+ownCashbookFirst+`
		LIMIT 1`, y.Starts).Scan(&previous, &accounts)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return nil, err
	}
	ledger := uuid()
	_, err = tx.Exec(ctx, `INSERT INTO events(id,name,starts,ends,accounts,general_ledger,fiscal_year)
		VALUES($1,'General cashbook',$2,$3,$4,true,$5)`, ledger, y.Starts, y.Ends, accounts, y.ID)
	if err != nil {
		return nil, err
	}
	if err = audit(ctx, tx, ledger, user, "Geschäftsjahr angelegt", y.ID); err != nil {
		return nil, err
	}
	if previous != "" {
		if err = inheritFireAccounts(ctx, tx, previous, ledger, user, y.Starts); err != nil {
			return nil, err
		}
	}
	return y, tx.Commit(ctx)
}

// inheritFireAccounts gives the new general cashbook a local account for each active fire brigade
// account the previous year's cashbook uses, linked as there. The local accounts are recorded on
// the creator's online device in the new cashbook, the one the creator uses when opening it.
func inheritFireAccounts(ctx context.Context, tx pgx.Tx, from, to, user, start string) error {
	rows, err := tx.Query(ctx, `SELECT a.id::text,a.name FROM fire_accounts a
		WHERE a.active AND EXISTS(SELECT FROM fire_account_links l WHERE l.event=$1 AND l.account=a.id) ORDER BY lower(a.name),a.id`, from)
	if err != nil {
		return err
	}
	used, err := pgx.CollectRows(rows, pgx.RowToStructByPos[struct{ ID, Name string }])
	if err != nil || len(used) == 0 {
		return err
	}
	var device string
	err = tx.QueryRow(ctx, `INSERT INTO devices(id,username,event,name,secret,expires,online_actor)
		VALUES($1,$2,$3,$2,''::bytea,now(),true) RETURNING id::text`, uuid(), user, to).Scan(&device)
	if err != nil {
		return err
	}
	for _, account := range used {
		if err = linkLocalAccount(ctx, tx, to, "", device, account.ID, account.Name, start); err != nil {
			return err
		}
		if err = audit(ctx, tx, to, user, "Feuerwehrkonto zugeordnet", account.ID); err != nil {
			return err
		}
	}
	return nil
}

func (a *app) editYear(ctx context.Context, w http.ResponseWriter, r *http.Request) (any, error) {
	var in struct {
		Year              string
		Previous, Updated eventDetails
	}
	if err := read(r, &in); err != nil {
		return nil, err
	}
	next := in.Updated
	next.Name = strings.TrimSpace(next.Name)
	if !idPattern.MatchString(in.Year) || !validYearDetails(next.Name, next.Starts, next.Ends) {
		return nil, fail("Check the fiscal year name, start date and end date.")
	}
	tx, err := a.db.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	if err = requireBookkeeper(ctx, tx, r); err != nil {
		return nil, err
	}
	if _, err = tx.Exec(ctx, "SELECT pg_advisory_xact_lock(751025)"); err != nil {
		return nil, err
	}
	user, err := bookkeeper(ctx, tx, r, true)
	if err != nil {
		return nil, err
	}
	var current eventDetails
	var closed bool
	var ledger string
	err = tx.QueryRow(ctx, `SELECT y.name,y.starts::text,y.ends::text,y.closed OR e.closed,e.id::text
		FROM fiscal_years y JOIN events e ON e.fiscal_year=y.id AND e.general_ledger
		WHERE y.id=$1 ORDER BY `+ownCashbookFirst+`
		LIMIT 1 FOR UPDATE OF y,e`, in.Year).Scan(&current.Name, &current.Starts, &current.Ends, &closed, &ledger)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, problem{404, "Fiscal year not found."}
	}
	if err != nil {
		return nil, err
	}
	if closed {
		return nil, problem{409, "The fiscal year or cashbook is closed. Reopen it before editing."}
	}
	if current == next {
		return true, tx.Commit(ctx)
	}
	if current != in.Previous {
		return nil, problem{409, "The fiscal year has changed. Reopen the edit dialog."}
	}
	if current.Starts != next.Starts || current.Ends != next.Ends {
		var blocker string
		err = tx.QueryRow(ctx, `SELECT CASE
 WHEN EXISTS(SELECT FROM period_closures p JOIN fiscal_years y ON y.id=p.fiscal_year WHERE y.id=$1 AND p.reopened_at IS NULL AND p.starts=y.starts AND p.ends=y.ends) THEN 'Reopen the full-year closure before changing its dates.'
			WHEN EXISTS(SELECT FROM events WHERE fiscal_year=$1 AND id<>$5 AND (starts<$2 OR ends>$3))
				THEN 'The new date range must include all assigned events and other workspaces.'
			WHEN EXISTS(SELECT FROM entries j JOIN events e ON e.id=j.event WHERE e.fiscal_year=$1 AND j.kind=ANY($4::text[])
				AND ((j.data->>'Date')::date NOT BETWEEN $2 AND $3 OR (CASE WHEN j.kind='period' THEN j.data->>'To' END)::date NOT BETWEEN $2 AND $3))
				THEN 'The new date range must include all existing entries, counts and accounting periods.'
			WHEN EXISTS(SELECT FROM period_closures WHERE fiscal_year=$1 AND reopened_at IS NULL AND (starts<$2 OR ends>$3))
				THEN 'A closed accounting period falls outside the new date range.'
			WHEN EXISTS(SELECT FROM cash_audits WHERE event=$5 AND until NOT BETWEEN $2 AND $3)
				THEN 'A cash audit falls outside the new date range.'
			ELSE '' END`, in.Year, next.Starts, next.Ends, fiscalDatedKinds, ledger).Scan(&blocker)
		if err != nil {
			return nil, err
		}
		if blocker != "" {
			return nil, problem{409, blocker}
		}
	}
	if _, err = tx.Exec(ctx, "UPDATE fiscal_years SET name=$2,starts=$3,ends=$4 WHERE id=$1", in.Year, next.Name, next.Starts, next.Ends); err != nil {
		return nil, yearWriteError(err)
	}
	if _, err = tx.Exec(ctx, "UPDATE events SET starts=$2,ends=$3 WHERE id=$1", ledger, next.Starts, next.Ends); err != nil {
		return nil, err
	}
	if err = audit(ctx, tx, ledger, user, "Geschäftsjahr bearbeitet", in.Year); err != nil {
		return nil, err
	}
	return true, tx.Commit(ctx)
}

func (a *app) createEvent(ctx context.Context, r *http.Request, proof basicProof, e event) (event, error) {
	e.ID, e.Closed = uuid(), false
	tx, err := a.db.Begin(ctx)
	if err != nil {
		return e, err
	}
	defer tx.Rollback(ctx)
	user, err := fiscalBookkeeper(ctx, tx, r, proof)
	if err != nil {
		return e, err
	}
	if e.Year == "" && offlineEnabled() {
		_, err = tx.Exec(ctx, "INSERT INTO events(id,name,starts,ends,accounts,general_ledger) VALUES($1,$2,$3,$4,$5,$6)", e.ID, e.Name, e.Starts, e.Ends, e.Accounts, e.General)
		if err != nil {
			return e, err
		}
		return e, tx.Commit(ctx)
	}
	if !idPattern.MatchString(e.Year) {
		return e, fail("Select a fiscal year.")
	}
	if e.General {
		return e, fail("The general cashbook is created with the fiscal year.")
	}
	// An administrator can add an event to a closed fiscal year, so cashbook
	// bookings can be assigned to it. It is closed from the start and takes
	// no bookings of its own.
	var yearClosed bool
	if err = tx.QueryRow(ctx, "SELECT closed FROM fiscal_years WHERE id=$1", e.Year).Scan(&yearClosed); errors.Is(err, pgx.ErrNoRows) {
		return e, fail("Select a fiscal year.")
	} else if err != nil {
		return e, err
	}
	action := "Veranstaltung im Geschäftsjahr angelegt"
	if yearClosed {
		var role string
		if err = tx.QueryRow(ctx, "SELECT role FROM users WHERE name=$1", user).Scan(&role); err != nil {
			return e, err
		}
		if role != roleAdmin {
			return e, problem{403, "Only an administrator can add an event to a closed fiscal year."}
		}
		e.Closed, action = true, "Veranstaltung im abgeschlossenen Geschäftsjahr nachgetragen"
	}
	tag, err := tx.Exec(ctx, `INSERT INTO events(id,name,starts,ends,accounts,fiscal_year,closed)
		SELECT $1,$2,$3,$4,$5,id,$7 FROM fiscal_years WHERE id=$6 AND starts<=$3 AND ends>=$4`,
		e.ID, e.Name, e.Starts, e.Ends, e.Accounts, e.Year, e.Closed)
	if err != nil {
		return e, err
	}
	if tag.RowsAffected() == 0 {
		return e, fail("The event must fall entirely within the selected fiscal year.")
	}
	if !yearClosed {
		if err = checkYearSetup(ctx, tx, e.ID); err != nil {
			return e, err
		}
	}
	if err = audit(ctx, tx, e.ID, user, action, e.Year); err != nil {
		return e, err
	}
	return e, tx.Commit(ctx)
}

var fiscalDatedKinds = strings.Fields("bill income expense refund deposit deposit-return transfer outlay reimbursement card fee payout donation sponsorship payment presale supply skim return cashback opening actual count period")

// Membership must remain stable for an approved fiscal snapshot, including
// existing entries recorded outside the event dates.
func checkYearSetup(ctx context.Context, tx pgx.Tx, eventID string) error {
	if err := requireOpenYear(ctx, tx, eventID); err != nil {
		return err
	}
	var frozen bool
	err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM events e JOIN period_closures p ON (p.fiscal_year IS NULL OR p.fiscal_year=e.fiscal_year)
		WHERE e.id=$1 AND p.reopened_at IS NULL AND ((e.starts<=p.ends AND e.ends>=p.starts)
			OR EXISTS(SELECT 1 FROM entries j WHERE j.event=e.id AND (j.data->>'Date')::date BETWEEN p.starts AND p.ends)))`, eventID).Scan(&frozen)
	if err != nil {
		return err
	}
	if frozen {
		return problem{409, "This workspace falls within a closed period in this fiscal year."}
	}
	return nil
}

func fiscalDateAllowed(ctx context.Context, tx pgx.Tx, eventID string, o op) error {
	if !slices.Contains(fiscalDatedKinds, o.Kind) {
		return nil
	}
	end := o.Data.Date
	if o.Kind == "period" {
		end = o.Data.To
	}
	var outside bool
	err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM events e JOIN fiscal_years y ON y.id=e.fiscal_year
		WHERE e.id=$1 AND (y.starts>$2::date OR y.ends<$3::date))`, eventID, o.Data.Date, end).Scan(&outside)
	if err != nil {
		return err
	}
	if outside {
		return fail("The posting date or period end falls outside the fiscal year.")
	}
	return nil
}

func (a *app) assignYear(ctx context.Context, w http.ResponseWriter, r *http.Request) (any, error) {
	_, role, proof, err := a.authenticateDigest(ctx, a.db, r)
	if err != nil {
		return nil, err
	}
	if !keepsBooks(role) {
		return nil, problem{403, "Write access is required."}
	}
	var in struct{ Year, Event string }
	if err = read(r, &in); err != nil {
		return nil, err
	}
	if !idPattern.MatchString(in.Year) || !idPattern.MatchString(in.Event) {
		return nil, fail("Select a fiscal year and workspace.")
	}
	tx, err := a.db.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	user, err := fiscalBookkeeper(ctx, tx, r, proof)
	if err != nil {
		return nil, err
	}
	// Writers hold the same event row lock while accepting entries. After acquiring it,
	// validation sees all previously committed entries in a fresh statement snapshot.
	var previous string
	err = tx.QueryRow(ctx, "SELECT coalesce(fiscal_year::text,'') FROM events WHERE id=$1 FOR UPDATE", in.Event).Scan(&previous)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, fail("Unknown workspace.")
	}
	if err != nil {
		return nil, err
	}
	if previous == in.Year {
		return true, tx.Commit(ctx)
	}
	if previous != "" {
		return nil, problem{409, "This workspace already belongs to another fiscal year."}
	}
	tag, err := tx.Exec(ctx, `UPDATE events e SET fiscal_year=y.id FROM fiscal_years y
		WHERE e.id=$1 AND y.id=$2 AND e.starts>=y.starts AND e.ends<=y.ends
		AND NOT EXISTS(SELECT 1 FROM entries j WHERE j.event=e.id AND j.kind=ANY($3::text[]) AND
			((j.data->>'Date')::date NOT BETWEEN y.starts AND y.ends OR
			 (CASE WHEN j.kind='period' THEN j.data->>'To' END)::date NOT BETWEEN y.starts AND y.ends))`, in.Event, in.Year, fiscalDatedKinds)
	if err != nil {
		return nil, err
	}
	if tag.RowsAffected() != 1 {
		return nil, fail("The workspace and all its existing transactions must fall within the fiscal year.")
	}
	if err = checkYearSetup(ctx, tx, in.Event); err != nil {
		return nil, err
	}
	if err = audit(ctx, tx, in.Event, user, "Bestehenden Arbeitsbereich zugeordnet", in.Year); err != nil {
		return nil, err
	}
	return true, tx.Commit(ctx)
}

// deleteYear removes a fiscal year entered by mistake while it holds nothing:
// no event, no booking, count, document or closing. Its general cashbook stays
// as a deleted workspace record without the year, so the audit trail still
// names it, with the accounts it took over from the year before.
func (a *app) deleteYear(ctx context.Context, w http.ResponseWriter, r *http.Request) (any, error) {
	var in struct{ Year string }
	if err := read(r, &in); err != nil {
		return nil, err
	}
	if !idPattern.MatchString(in.Year) {
		return nil, fail("Select a fiscal year.")
	}
	tx, err := a.db.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	if err = requireBookkeeper(ctx, tx, r); err != nil {
		return nil, err
	}
	if _, err = tx.Exec(ctx, "SELECT pg_advisory_xact_lock(751025)"); err != nil {
		return nil, err
	}
	user, err := bookkeeper(ctx, tx, r, true)
	if err != nil {
		return nil, err
	}
	var closed bool
	err = tx.QueryRow(ctx, "SELECT closed FROM fiscal_years WHERE id=$1 FOR UPDATE", in.Year).Scan(&closed)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, problem{404, "Fiscal year not found."}
	}
	if err != nil {
		return nil, err
	}
	rows, err := tx.Query(ctx, "SELECT id::text FROM events WHERE fiscal_year=$1 AND general_ledger ORDER BY id FOR UPDATE", in.Year)
	if err != nil {
		return nil, err
	}
	ledgers, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return nil, err
	}
	var blocker string
	err = tx.QueryRow(ctx, `SELECT CASE
		WHEN $3 THEN 'A closed fiscal year cannot be deleted.'
		WHEN cardinality($2::uuid[])<>1 OR EXISTS(SELECT FROM events WHERE fiscal_year=$1 AND NOT general_ledger)
			THEN 'Delete the events of this fiscal year first.'
		WHEN EXISTS(SELECT FROM entries WHERE event=ANY($2) AND kind<>'account')
			OR EXISTS(SELECT FROM event_bookings WHERE ledger=ANY($2))
			THEN 'This fiscal year has bookings. Only an empty fiscal year can be deleted.'
		WHEN EXISTS(SELECT FROM originals WHERE event=ANY($2)) THEN 'This fiscal year has issued original documents.'
		WHEN EXISTS(SELECT FROM donation_reports WHERE event=ANY($2)) THEN 'This fiscal year has saved donation reviews.'
		WHEN EXISTS(SELECT FROM cash_audits WHERE event=ANY($2)) THEN 'A cash audit is on record for this fiscal year.'
		WHEN EXISTS(SELECT FROM event_closures WHERE event=ANY($2))
			OR EXISTS(SELECT FROM period_closures WHERE fiscal_year=$1 OR source_event=ANY($2))
			THEN 'A closing record exists for this fiscal year.'
		WHEN EXISTS(SELECT FROM fire_year_counts WHERE year=$1 OR opening_source_year=$1)
			THEN 'This fiscal year has account balances or passes them on to the next year.'
		WHEN EXISTS(SELECT FROM devices WHERE event=ANY($2) AND NOT online_actor AND NOT sealed)
			THEN 'Prepared devices still have open offline entry for this fiscal year.'
		WHEN EXISTS(SELECT FROM operations WHERE event=ANY($2) AND outcome='Konflikt') THEN 'Resolve the open entry conflicts first.'
		ELSE '' END`, in.Year, ledgers, closed).Scan(&blocker)
	if err != nil {
		return nil, err
	}
	if blocker != "" {
		return nil, problem{409, blocker}
	}
	ledger := ledgers[0]
	if _, err = tx.Exec(ctx, `UPDATE users SET account_revision=account_revision+1
		WHERE name IN (SELECT username FROM grants_event WHERE event=$1)`, ledger); err != nil {
		return nil, err
	}
	if _, err = tx.Exec(ctx, "DELETE FROM grants_event WHERE event=$1", ledger); err != nil {
		return nil, err
	}
	// Events deleted before keep their records too, without the year.
	if _, err = tx.Exec(ctx, `UPDATE event_records SET deleted_at=coalesce(deleted_at,now()),fiscal_year=NULL
		WHERE fiscal_year=$1 AND (id=$2 OR deleted_at IS NOT NULL)`, in.Year, ledger); err != nil {
		return nil, err
	}
	if err = audit(ctx, tx, ledger, user, "Leeres Geschäftsjahr gelöscht", in.Year); err != nil {
		return nil, err
	}
	if _, err = tx.Exec(ctx, "DELETE FROM fiscal_years WHERE id=$1", in.Year); err != nil {
		return nil, err
	}
	return true, tx.Commit(ctx)
}
