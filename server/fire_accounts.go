package main

import (
	"context"
	"errors"
	"net/http"
	"slices"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

type fireAccount struct {
	ID, Name string
	Active   bool
	Revision int
}
type localAccount struct {
	Event, Space, ID, Name, Master string
	Closed                         bool
}
type accountCount struct {
	Account, Year   string
	Opening, Actual *int64
}
type cashLine struct {
	Event, Space, Date, Label, Kind string
	Amount                          int64
}

// A documented account is linked to a general cashbook kept in total mode. Its bookings carry no
// account, so the closing checks only that the documented accounts add up to the cashbook, the
// Ledger balance. Cashbook names the group compared: cashbooks that share a documented account
// are compared together, since that account's balance holds money of each. A workspace with
// account assignment books its share of a documented account on its own opening and observed
// balance; those count as OpeningElsewhere and ActualElsewhere. Workspaces lists the cashbooks a
// documented account belongs to. A workspace's total and its bookings without an account also
// carry the workspace (Space, General) and Part, "total" or "unassigned", so the interface can
// name them in its own language; Name is the German wording.
type accountBalance struct {
	ID, Name, Space, Part               string
	Workspaces                          []string
	Shared, Documented, Ledger, General bool
	// OpeningStale marks an opening carried from a prior-year balance that is
	// another amount by now or whose fiscal year is open again. A balance saved
	// again with the same amount needs no review.
	OpeningStale bool
	// Differing names a balance recorded within the year that differs from the
	// book balance of its day. The year cannot close before it is corrected, so
	// the account has no settled difference.
	Differing                           *cashLine
	Opening, Actual, PriorActual        *int64
	Incoming, Outgoing, Transfers, Soll int64
	OpeningElsewhere, ActualElsewhere   int64
	Revision                            int
	Cashbook                            string
	Lines                               []cashLine
}

func (a *app) fireAccounts(ctx context.Context, w http.ResponseWriter, r *http.Request) (any, error) {
	opts := pgx.TxOptions{}
	if r.Method == "GET" {
		opts = pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly}
	}
	tx, err := a.db.BeginTx(ctx, opts)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	if r.Method == "POST" {
		if err = requireBookkeeper(ctx, tx, r); err != nil {
			return nil, err
		}
		if _, err = tx.Exec(ctx, "SELECT pg_advisory_xact_lock(751025)"); err != nil {
			return nil, err
		}
	}
	user, err := bookkeeper(ctx, tx, r, r.Method == "POST")
	if err != nil {
		return nil, err
	}
	if r.Method == "GET" {
		records, err := tx.Query(ctx, "SELECT id::text,name,active,revision FROM fire_accounts ORDER BY lower(name)")
		if err != nil {
			return nil, err
		}
		masters, err := pgx.CollectRows(records, pgx.RowToStructByPos[fireAccount])
		if err != nil {
			return nil, err
		}
		records, err = tx.Query(ctx, `SELECT e.id::text,e.name,j.id,j.data->>'Label',coalesce(l.account::text,''),e.closed OR y.closed FROM entries j
   JOIN events e ON e.id=j.event JOIN fiscal_years y ON y.id=e.fiscal_year LEFT JOIN fire_account_links l ON l.event=e.id AND l.local_id=j.id
   WHERE j.kind IN ('account','wallet') ORDER BY y.starts DESC,e.name,j.data->>'Label'`)
		if err != nil {
			return nil, err
		}
		locals, err := pgx.CollectRows(records, pgx.RowToStructByPos[localAccount])
		if err != nil {
			return nil, err
		}
		// The balances recorded per fiscal year, so that each account shows them.
		records, err = tx.Query(ctx, `SELECT c.account::text,y.name,c.opening,c.actual FROM fire_year_counts c
   JOIN fiscal_years y ON y.id=c.year ORDER BY y.starts DESC`)
		if err != nil {
			return nil, err
		}
		counts, err := pgx.CollectRows(records, pgx.RowToStructByPos[accountCount])
		return map[string]any{"accounts": masters, "locals": locals, "counts": counts}, err
	}
	var q struct {
		Action, ID, Name, Event, Local, Year string
		Active                               bool
		Revision                             int
		Opening, Actual                      *int64
		Unlink                               bool
	}
	if err = read(r, &q); err != nil {
		return nil, err
	}
	var eventID any
	var action, subject string
	switch q.Action {
	case "create", "edit":
		name := strings.TrimSpace(q.Name)
		if name == "" || chars(name) > 160 {
			return nil, fail("Enter an account name.")
		}
		if q.Action == "create" {
			q.ID = uuid()
			_, err = tx.Exec(ctx, "INSERT INTO fire_accounts(id,name) VALUES($1,$2)", q.ID, name)
		} else {
			if !idPattern.MatchString(q.ID) {
				return nil, fail("Select an account.")
			}
			tag, e := tx.Exec(ctx, "UPDATE fire_accounts SET name=$2,active=$3,revision=revision+1 WHERE id=$1 AND revision=$4", q.ID, name, q.Active, q.Revision)
			err = e
			if err == nil && tag.RowsAffected() != 1 {
				return nil, problem{409, "The account balance has changed. Reload it."}
			}
		}
		if err != nil {
			var dbErr *pgconn.PgError
			if errors.As(err, &dbErr) && dbErr.Code == "23505" {
				return nil, problem{409, "This account name is already in use."}
			}
			return nil, err
		}
		action = "Feuerwehrkonto gepflegt"
		subject = q.ID
	case "create-in-year":
		// One step for a new account: it is created, kept in the general cashbook
		// of the chosen fiscal year and, if given, takes its opening balance there.
		name := strings.TrimSpace(q.Name)
		if name == "" || chars(name) > 160 {
			return nil, fail("Enter an account name.")
		}
		if !idPattern.MatchString(q.Year) {
			return nil, fail("Select a fiscal year and account.")
		}
		if q.Opening != nil && (*q.Opening < 0 || *q.Opening > 999999999999) {
			return nil, fail("Check the balance.")
		}
		var ledger, start string
		err = tx.QueryRow(ctx, `SELECT e.id::text,e.starts::text FROM events e JOIN fiscal_years y ON e.fiscal_year=y.id WHERE y.id=$1 AND NOT y.closed AND NOT e.closed AND e.general_ledger ORDER BY e.id LIMIT 1`, q.Year).Scan(&ledger, &start)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, fail("An open fiscal year is required.")
		}
		if err != nil {
			return nil, err
		}
		d, e := lockOnlineEvent(ctx, tx, r, ledger)
		if e != nil {
			return nil, e
		}
		// The cashbook may have closed while it was being locked.
		if d.Closed {
			return nil, problem{409, "This workspace is closed."}
		}
		if err = checkYearSetup(ctx, tx, ledger); err != nil {
			return nil, err
		}
		q.ID = uuid()
		if _, err = tx.Exec(ctx, "INSERT INTO fire_accounts(id,name) VALUES($1,$2)", q.ID, name); err != nil {
			var dbErr *pgconn.PgError
			if errors.As(err, &dbErr) && dbErr.Code == "23505" {
				return nil, problem{409, "This account name is already in use."}
			}
			return nil, err
		}
		if err = linkLocalAccount(ctx, tx, ledger, "", d.ID, q.ID, name, start); err != nil {
			return nil, err
		}
		// Each part is audited as it would be on its own.
		if _, err = tx.Exec(ctx, "INSERT INTO audit(event,username,action,subject) VALUES(NULL,$1,'Feuerwehrkonto gepflegt',$2),($3,$1,'Feuerwehrkonto zugeordnet',$2)", user, q.ID, ledger); err != nil {
			return nil, err
		}
		if q.Opening == nil {
			return q.ID, tx.Commit(ctx)
		}
		count := yearCount{Year: q.Year, Account: q.ID, Opening: q.Opening}
		if err = count.save(ctx, tx); err != nil {
			return nil, err
		}
		eventID = ledger
		action = "Jahreskontenstand erfasst"
		subject = count.subject()
	case "link":
		if !idPattern.MatchString(q.ID) || !idPattern.MatchString(q.Event) {
			return nil, fail("Select a fire brigade account and workspace.")
		}
		d, e := lockOnlineEvent(ctx, tx, r, q.Event)
		if e != nil {
			return nil, e
		}
		if d.Closed {
			return nil, problem{409, "This workspace is closed."}
		}
		if err = checkYearSetup(ctx, tx, q.Event); err != nil {
			return nil, err
		}
		var name, start string
		if err = tx.QueryRow(ctx, "SELECT a.name,e.starts::text FROM fire_accounts a,events e WHERE a.id=$1 AND a.active AND e.id=$2", q.ID, q.Event).Scan(&name, &start); errors.Is(err, pgx.ErrNoRows) {
			return nil, fail("Select an active account.")
		} else if err != nil {
			return nil, err
		}
		if q.Local == "" {
			var exists bool
			if err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT FROM fire_account_links WHERE event=$1 AND account=$2)", q.Event, q.ID).Scan(&exists); err != nil {
				return nil, err
			}
			if exists {
				return true, tx.Commit(ctx)
			}
		}
		if err = linkLocalAccount(ctx, tx, q.Event, q.Local, d.ID, q.ID, name, start); err != nil {
			return nil, err
		}
		eventID = q.Event
		action = "Feuerwehrkonto zugeordnet"
		subject = q.ID
	case "count", "carry":
		if !idPattern.MatchString(q.Year) || !idPattern.MatchString(q.ID) {
			return nil, fail("Select a fiscal year and account.")
		}
		var ledger string
		err = tx.QueryRow(ctx, `SELECT e.id::text FROM events e JOIN fiscal_years y ON e.fiscal_year=y.id WHERE y.id=$1 AND NOT y.closed AND NOT e.closed AND e.general_ledger ORDER BY e.id LIMIT 1`, q.Year).Scan(&ledger)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, fail("An open fiscal year is required.")
		}
		if err != nil {
			return nil, err
		}
		count := yearCount{Year: q.Year, Account: q.ID, Opening: q.Opening, Actual: q.Actual, Revision: q.Revision, Unlink: q.Unlink}
		if q.Action == "carry" {
			if err = count.carry(ctx, tx); errors.Is(err, pgx.ErrNoRows) {
				return nil, fail("The immediately preceding fiscal year has no confirmed closing balance.")
			}
			if err != nil {
				return nil, err
			}
			// The dialog names the balance it takes over; another one by now needs a fresh look.
			if q.Opening != nil && *q.Opening != *count.Opening {
				return nil, problem{409, "The prior-year closing balance has changed. Open the account reconciliation again and review it."}
			}
		}
		for _, v := range []*int64{count.Opening, count.Actual} {
			if v != nil && (*v < 0 || *v > 999999999999) {
				return nil, fail("Check the balance.")
			}
		}
		if err = count.save(ctx, tx); err != nil {
			return nil, err
		}
		eventID = ledger
		action = "Jahreskontenstand erfasst"
		subject = count.subject()
	default:
		return nil, fail("Unknown account action.")
	}
	if _, err = tx.Exec(ctx, "INSERT INTO audit(event,username,action,subject) VALUES($1,$2,$3,$4)", eventID, user, action, subject); err != nil {
		return nil, err
	}
	return q.ID, tx.Commit(ctx)
}

// linkLocalAccount links a workspace's local account to a fire brigade account. Without a local ID
// it first creates the local account, named after the fire brigade account and dated date.
func linkLocalAccount(ctx context.Context, tx pgx.Tx, event, local, device, account, name, date string) error {
	if local == "" {
		local = uuid()
		if _, err := tx.Exec(ctx, "INSERT INTO entries(event,id,revision,device,kind,data) VALUES($1,$2,1,$3,'account',$4)", event, local, device, data{Label: name, Date: date}); err != nil {
			return err
		}
	}
	tag, err := tx.Exec(ctx, `INSERT INTO fire_account_links(event,local_id,account) SELECT event,id,$3 FROM entries WHERE event=$1 AND id=$2 AND kind IN ('account','wallet') ON CONFLICT DO NOTHING`, event, local, account)
	if err != nil {
		return err
	}
	if tag.RowsAffected() != 1 {
		return problem{409, "The local account is missing or has already been assigned."}
	}
	return nil
}

// yearCount is one fire brigade account's opening and observed balance in a fiscal year. Revision
// is the stored count's revision, 0 before the first one. A carried opening names the count it
// was taken from until another amount is recorded or Unlink keeps this one as the account's own.
type yearCount struct {
	Year, Account   string
	Opening, Actual *int64
	Revision        int
	Carried, Unlink bool
	SourceYear      *string
	SourceRevision  *int
}

// carry takes the account's confirmed closing balance of the immediately preceding fiscal year as
// its opening, provided that year is closed. It returns pgx.ErrNoRows when there is none. Without
// an observed balance of its own, the count takes the one already recorded, which save keeps, so
// that the audit line names it.
func (c *yearCount) carry(ctx context.Context, tx pgx.Tx) error {
	c.Carried = true
	err := tx.QueryRow(ctx, `SELECT c.actual,c.year::text,c.revision FROM fire_year_counts c JOIN fiscal_years y ON y.id=c.year WHERE c.account=$1 AND c.actual IS NOT NULL AND y.closed AND y.id=(SELECT id FROM fiscal_years WHERE ends<(SELECT starts FROM fiscal_years WHERE id=$2) ORDER BY ends DESC LIMIT 1)`, c.Account, c.Year).Scan(&c.Opening, &c.SourceYear, &c.SourceRevision)
	if err != nil || c.Actual != nil {
		return err
	}
	err = tx.QueryRow(ctx, "SELECT actual FROM fire_year_counts WHERE year=$1 AND account=$2", c.Year, c.Account).Scan(&c.Actual)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	return err
}

// save stores the count if the account is used in the year and the count is still at Revision. A
// carried opening keeps an observed balance already recorded.
func (c yearCount) save(ctx context.Context, tx pgx.Tx) error {
	tag, err := tx.Exec(ctx, `INSERT INTO fire_year_counts(year,account,opening,actual,revision,opening_source_year,opening_source_revision)
   SELECT $1,$2,$3::bigint,$4::bigint,1,$7::uuid,$8::integer WHERE EXISTS(SELECT FROM fire_account_links l JOIN events e ON e.id=l.event WHERE e.fiscal_year=$1 AND l.account=$2 AND (e.accounts OR e.general_ledger))
    AND ($5::integer=0 OR EXISTS(SELECT FROM fire_year_counts WHERE year=$1 AND account=$2 AND revision=$5))
   ON CONFLICT(year,account) DO UPDATE SET opening=excluded.opening,
      actual=CASE WHEN $6 AND excluded.actual IS NULL THEN fire_year_counts.actual ELSE excluded.actual END,
      opening_source_year=CASE WHEN NOT $6 AND NOT $9 AND excluded.opening IS NOT DISTINCT FROM fire_year_counts.opening THEN fire_year_counts.opening_source_year ELSE excluded.opening_source_year END,
      opening_source_revision=CASE WHEN NOT $6 AND NOT $9 AND excluded.opening IS NOT DISTINCT FROM fire_year_counts.opening THEN fire_year_counts.opening_source_revision ELSE excluded.opening_source_revision END,
      revision=fire_year_counts.revision+1 WHERE fire_year_counts.revision=$5`, c.Year, c.Account, c.Opening, c.Actual, c.Revision, c.Carried, c.SourceYear, c.SourceRevision, c.Unlink)
	if err != nil {
		return err
	}
	if tag.RowsAffected() != 1 {
		return problem{409, "The assignment or fiscal year has changed. Reload."}
	}
	return nil
}

// subject describes the count for the audit log.
func (c yearCount) subject() string {
	display := func(n *int64) string {
		if n == nil {
			return "offen"
		}
		return strconv.FormatInt(*n, 10) + " Cent"
	}
	return c.Account + " · Anfang " + display(c.Opening) + " · Ist " + display(c.Actual)
}

func yearAccountBalances(ctx context.Context, tx pgx.Tx, year string) ([]accountBalance, error) {
	rows, err := tx.Query(ctx, `SELECT e.id::text,e.name,e.general_ledger,e.accounts,j.kind,j.id,coalesce(j.data->>'Account',''),coalesce(j.data->>'To',''),
 coalesce((j.data->>'Amount')::bigint,0),j.data->>'Date',j.data->>'Label',coalesce(l.account::text,''),coalesce(a.name,'')
 FROM events e JOIN entries j ON j.event=e.id LEFT JOIN fire_account_links l ON l.event=e.id AND l.local_id=j.id LEFT JOIN fire_accounts a ON a.id=l.account
 WHERE e.fiscal_year=$1 AND (j.kind IN ('account','wallet') OR j.kind IN ('opening','actual') AND j.data->>'Amount' IS NOT NULL OR j.kind=ANY($2)) ORDER BY j.data->>'Date',e.id,j.id`, year, journalKinds)
	if err != nil {
		return nil, err
	}
	balances := map[string]*accountBalance{}
	linked := map[string]string{}
	names := map[string]string{}
	documents := map[string][]string{}
	type booking struct {
		cashLine
		id            string
		general, mode bool
		account, to   string
	}
	var entries []booking
	recorded, modes := map[string][]row{}, map[string]bool{}
	for rows.Next() {
		var b booking
		var id, master, name string
		if err = rows.Scan(&b.Event, &b.Space, &b.general, &b.mode, &b.Kind, &id, &b.account, &b.to, &b.Amount, &b.Date, &b.Label, &master, &name); err != nil {
			rows.Close()
			return nil, err
		}
		if b.Kind == "account" || b.Kind == "wallet" {
			key := b.Event + "/" + id
			names[key] = b.Label + " · " + b.Space
			if master != "" {
				linked[key] = master
				names[key] = name
				documented := b.general && !b.mode
				if b.mode || documented {
					if balances[master] == nil {
						balances[master] = &accountBalance{ID: master, Name: name, Shared: true}
					}
					balances[master].Documented = balances[master].Documented || documented
					if documented {
						documents[master] = append(documents[master], b.Event)
						// The cashbook joins the comparison even before it has a booking: without an
						// opening and an observed balance it then keeps its group from adding up.
						if balances[b.Event] == nil {
							balances[b.Event] = &accountBalance{ID: b.Event, Name: b.Space + " · Gesamt", Space: b.Space, Part: "total", General: true, Ledger: true}
						}
					}
				}
			}
			continue
		}
		b.id = id
		entries = append(entries, b)
		recorded[b.Event] = append(recorded[b.Event], row{ID: id, Kind: b.Kind, Data: data{Date: b.Date, Account: b.account, To: b.to, Amount: &b.Amount}})
		modes[b.Event] = b.mode
	}
	rows.Close()
	if err = rows.Err(); err != nil {
		return nil, err
	}
	// A balance an earlier period closed with only repeats the book balance of
	// its day and adds nothing; one that differs from it is named.
	inside := map[string]bool{}
	for workspace, list := range recorded {
		standing, within := standingBalances(list, modes[workspace])
		for _, r := range within {
			inside[workspace+"/"+r.ID] = !repeatsBook(standing, r, modes[workspace])
		}
	}
	for _, b := range entries {
		differs, skipped := inside[b.Event+"/"+b.id]
		balance := func(id string) *accountBalance {
			key := b.Event + "/" + id
			name := names[key]
			// A general cashbook in total mode books everything to its total, as checkBalance does.
			if master := linked[key]; master != "" && (b.mode || !b.general) {
				if balances[master] == nil {
					balances[master] = &accountBalance{ID: master, Name: name, Shared: true}
				}
				return balances[master]
			}
			part := ""
			if !b.mode {
				key = b.Event
				name = b.Space + " · Gesamt"
				part = "total"
			}
			if name == "" {
				name = b.Space + " · ohne Kontozuordnung"
				part = "unassigned"
			}
			if balances[key] == nil {
				balances[key] = &accountBalance{ID: key, Name: name, Space: b.Space, Part: part, General: b.general, Ledger: b.general && !b.mode}
			}
			return balances[key]
		}
		src := balance(b.account)
		if differs && src.Differing == nil {
			src.Differing = &cashLine{Event: b.Event, Space: b.Space, Date: b.Date, Label: b.Label, Kind: b.Kind, Amount: b.Amount}
		}
		if skipped {
			continue
		}
		n := b.Amount
		switch b.Kind {
		case "opening":
			if src.Documented {
				src.OpeningElsewhere += n
			} else if !src.Shared || b.general {
				if src.Opening == nil {
					src.Opening = new(int64)
				}
				*src.Opening += n
			}
		case "actual":
			if src.Documented {
				src.ActualElsewhere += n
			} else if !src.Shared {
				if src.Actual == nil {
					src.Actual = new(int64)
				}
				*src.Actual += n
			}
		case "income", "payment", "donation", "presale", "card", "deposit":
			src.Incoming += n
		case "expense", "reimbursement", "fee", "refund", "deposit-return":
			src.Outgoing += n
		case "transfer", "return", "supply", "skim", "payout", "cashback":
			dest := balance(b.to)
			src.Transfers -= n
			dest.Transfers += n
			if dest != src {
				dest.Lines = append(dest.Lines, b.cashLine)
			}
		default:
			continue
		}
		src.Lines = append(src.Lines, b.cashLine)
	}
	rows, err = tx.Query(ctx, `SELECT c.account::text,c.opening,c.actual,c.revision,a.name,
		c.opening_source_year IS NOT NULL AND (NOT y.closed OR src.actual IS DISTINCT FROM c.opening)
		FROM fire_year_counts c JOIN fire_accounts a ON a.id=c.account
		LEFT JOIN fiscal_years y ON y.id=c.opening_source_year
		LEFT JOIN fire_year_counts src ON src.year=y.id AND src.account=c.account WHERE c.year=$1`, year)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		var opening, actual *int64
		var rev int
		var name string
		var stale bool
		if err = rows.Scan(&id, &opening, &actual, &rev, &name, &stale); err != nil {
			return nil, err
		}
		if balances[id] == nil {
			balances[id] = &accountBalance{ID: id, Name: name, Shared: true}
		}
		v := balances[id]
		if opening != nil {
			v.Opening = opening
		}
		v.Actual = actual
		v.Revision = rev
		v.OpeningStale = stale
	}
	if err = rows.Err(); err != nil {
		return nil, err
	}
	rows.Close()
	prior, err := tx.Query(ctx, `SELECT c.account::text,c.actual FROM fire_year_counts c JOIN fiscal_years y ON y.id=c.year
    WHERE c.actual IS NOT NULL AND y.closed AND y.id=(SELECT id FROM fiscal_years WHERE ends<(SELECT starts FROM fiscal_years WHERE id=$1) ORDER BY ends DESC LIMIT 1)`, year)
	if err != nil {
		return nil, err
	}
	defer prior.Close()
	for prior.Next() {
		var id string
		var n int64
		if err = prior.Scan(&id, &n); err != nil {
			return nil, err
		}
		if b := balances[id]; b != nil {
			b.PriorActual = &n
		}
	}
	if err = prior.Err(); err != nil {
		return nil, err
	}
	group := cashbookGroups(documents)
	result := make([]accountBalance, 0, len(balances))
	for _, v := range balances {
		switch {
		case v.Documented:
			v.Cashbook = group(documents[v.ID][0])
			v.Workspaces = slices.Compact(slices.Sorted(slices.Values(documents[v.ID])))
		case v.Ledger:
			v.Cashbook = group(v.ID)
		}
		v.Soll = v.Incoming - v.Outgoing + v.Transfers
		if v.Opening != nil {
			v.Soll += *v.Opening
		}
		result = append(result, *v)
	}
	slices.SortFunc(result, func(a, b accountBalance) int { return strings.Compare(a.Name, b.Name) })
	return result, rows.Err()
}

// cashbookGroups joins the general cashbooks that share a documented account and names each group
// by its smallest cashbook ID, so the result does not depend on the order of the links.
func cashbookGroups(documents map[string][]string) func(string) string {
	parent := map[string]string{}
	var find func(string) string
	find = func(id string) string {
		p, ok := parent[id]
		if !ok || p == id {
			return id
		}
		root := find(p)
		parent[id] = root
		return root
	}
	for _, cashbooks := range documents {
		for _, id := range cashbooks[1:] {
			a, b := find(cashbooks[0]), find(id)
			if a == b {
				continue
			}
			if b < a {
				a, b = b, a
			}
			parent[a], parent[b] = a, a
		}
	}
	return find
}

func (a *app) yearBalances(ctx context.Context, w http.ResponseWriter, r *http.Request) (any, error) {
	year := r.URL.Query().Get("year")
	if !idPattern.MatchString(year) {
		return nil, fail("Select a fiscal year.")
	}
	tx, err := a.db.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	if err = readsYear(ctx, tx, r, year); err != nil {
		return nil, err
	}
	balances, err := yearAccountBalances(ctx, tx, year)
	if err != nil {
		return nil, err
	}
	// What the year before ended with is a figure of that year.
	var before *string
	err = tx.QueryRow(ctx, `SELECT (SELECT id::text FROM fiscal_years
		WHERE ends<(SELECT starts FROM fiscal_years WHERE id=$1) ORDER BY ends DESC LIMIT 1)`, year).Scan(&before)
	if err != nil || before == nil {
		return balances, err
	}
	if may, err := mayReadYear(ctx, tx, r, *before); err != nil || may {
		return balances, err
	}
	for i := range balances {
		balances[i].PriorActual = nil
	}
	return balances, nil
}

// mayReadYear says whether an account reads the figures of a fiscal year: who
// keeps the books those of each, an auditor those of a year whose cashbook they
// were given.
func mayReadYear(ctx context.Context, tx pgx.Tx, r *http.Request, year string) (bool, error) {
	name, role, err := sessionAccount(ctx, tx, r, false)
	if err != nil || keepsBooks(role) {
		return err == nil, err
	}
	var given bool
	err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT FROM grants_event g JOIN events e ON e.id=g.event
		WHERE g.username=$1 AND e.general_ledger AND e.fiscal_year=$2)`, name, year).Scan(&given)
	return given && seesReports(role), err
}

func readsYear(ctx context.Context, tx pgx.Tx, r *http.Request, year string) error {
	may, err := mayReadYear(ctx, tx, r, year)
	if err == nil && !may {
		err = problem{403, bookkeepOnly}
	}
	return err
}
