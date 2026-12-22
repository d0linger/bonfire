package main

import (
	"context"
	"errors"
	"maps"
	"slices"
	"strings"

	"github.com/jackc/pgx/v5"
)

type closingIssue struct {
	Area, Message string
	// Postings names the postings an observed balance no longer covers, each
	// as ID:revision, so the checklist lists the ones this check found.
	Postings []string `json:",omitempty"`
}

// A preview uses the same rules as closing. The final write checks them again under lock.
func closingPreview(ctx context.Context, tx pgx.Tx, d device, entries []row, pending, conflicts int) ([]closingIssue, error) {
	issues := []closingIssue{}
	add := func(area string, err error) {
		if err != nil {
			issues = append(issues, closingIssue{Area: area, Message: err.Error()})
		}
	}
	if pending != 0 || conflicts != 0 {
		add("discrepancies", fail("Finish recording on all devices and resolve outstanding discrepancies."))
	}
	if err := eventBalance(ctx, tx, d, entries); err != nil {
		var domain problem
		if !errors.As(err, &domain) {
			return nil, err
		}
		issues = append(issues, closingIssue{Area: "balances", Message: err.Error(), Postings: latePostingIDs(entries, d.Accounts)})
	}
	if err := completeAttachments(entries); err != nil {
		add("documents", err)
	} else {
		add("wallets", validateSettlement(entries))
	}
	add("payments", checkOpenPayments(entries))
	var domain problem
	if err := validateCarry(ctx, tx, d.Event, entries); err != nil {
		if !errors.As(err, &domain) {
			return nil, err
		}
		add("balances", err)
	}
	if !keepsBooks(d.Role) {
		return issues, nil
	}
	var year string
	if err := tx.QueryRow(ctx, "SELECT coalesce(fiscal_year::text,'') FROM events WHERE id=$1 AND general_ledger", d.Event).Scan(&year); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return issues, nil
		}
		return nil, err
	}
	if year == "" {
		return issues, nil
	}
	if err := checkYearEvents(ctx, tx, year, d.Event); err != nil {
		if !errors.As(err, &domain) {
			return nil, err
		}
		add("events", err)
	}
	balances, err := yearAccountBalances(ctx, tx, year)
	if err != nil {
		return nil, err
	}
	for _, err := range annualAccountProblems(balances) {
		add("annual-accounts", err)
	}
	return issues, nil
}

// annualAccountProblems lists what keeps the annual account reconciliation from closing.
func annualAccountProblems(balances []accountBalance) []error {
	var problems []error
	for _, b := range balances {
		if !b.Shared || b.Documented {
			continue
		}
		// A balance not yet recorded is named as such, not as a difference.
		switch {
		case b.Opening == nil:
			problems = append(problems, fail("The opening balance is still missing: "+b.Name))
		case b.Actual == nil:
			problems = append(problems, fail("The observed balance is still missing: "+b.Name))
		case *b.Actual != b.Soll:
			problems = append(problems, fail("Check the annual account reconciliation: "+b.Name))
		}
	}
	if err := documentedBalanceProblem(balances); err != nil {
		problems = append(problems, err)
	}
	return problems
}

// documentedBalanceProblem checks the accounts of a general cashbook kept in total mode. Its
// bookings carry no account, so no account has an expected balance of its own: once balances are
// recorded for a cashbook, every account documenting it needs both, and together they must give
// that cashbook's opening and observed balance plus what workspaces with account assignment hold
// on these accounts. With nothing recorded the cashbook closes on its total alone. A year with
// several general cashbooks compares each group of cashbooks that share accounts on its own.
func documentedBalanceProblem(balances []accountBalance) error {
	type sums struct {
		opening, actual    int64
		recorded, complete bool
	}
	documented, ledgers, elsewhere := map[string]*sums{}, map[string]*sums{}, map[string]*sums{}
	group := func(groups map[string]*sums, cashbook string) *sums {
		s := groups[cashbook]
		if s == nil {
			s = &sums{complete: true}
			groups[cashbook] = s
		}
		return s
	}
	add := func(groups map[string]*sums, b accountBalance) {
		s := group(groups, b.Cashbook)
		s.recorded = s.recorded || b.Opening != nil || b.Actual != nil
		if b.Opening == nil || b.Actual == nil {
			s.complete = false
			return
		}
		s.opening += *b.Opening
		s.actual += *b.Actual
	}
	for _, b := range balances {
		switch {
		case b.Documented:
			add(documented, b)
			e := group(elsewhere, b.Cashbook)
			e.opening += b.OpeningElsewhere
			e.actual += b.ActualElsewhere
		case b.Ledger:
			add(ledgers, b)
		}
	}
	for _, cashbook := range slices.Sorted(maps.Keys(documented)) {
		s, e := documented[cashbook], elsewhere[cashbook]
		if !s.recorded {
			continue
		}
		if !s.complete {
			return fail("Record the opening and observed balance of every documented account.")
		}
		l := ledgers[cashbook]
		if l == nil || !l.complete || l.opening+e.opening != s.opening || l.actual+e.actual != s.actual {
			return fail("The documented account balances do not add up to the cashbook's opening and observed balance.")
		}
	}
	return nil
}

func requireOpenYear(ctx context.Context, tx pgx.Tx, event string) error {
	var closed bool
	err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT FROM events e JOIN fiscal_years y ON y.id=e.fiscal_year WHERE e.id=$1 AND y.closed)`, event).Scan(&closed)
	if err != nil {
		return err
	}
	if closed {
		return problem{409, "Reopen the fiscal year before making changes."}
	}
	return nil
}

// Called under the exclusive accounting lock, before checking the ledger and
// committing both closures in the same transaction.
func yearForClosure(ctx context.Context, tx pgx.Tx, d device) (fiscalYear, error) {
	var y fiscalYear
	if !d.Online || !keepsBooks(d.Role) {
		return y, problem{403, "Write access is required to close this fiscal year."}
	}
	err := tx.QueryRow(ctx, `SELECT y.id::text,y.name,y.starts::text,y.ends::text,y.closed FROM fiscal_years y JOIN events e ON e.fiscal_year=y.id WHERE e.id=$1 AND e.general_ledger`, d.Event).Scan(&y.ID, &y.Name, &y.Starts, &y.Ends, &y.Closed)
	if err == pgx.ErrNoRows {
		return y, fail("Open the fiscal year closing in the general cashbook.")
	}
	return y, err
}

func checkYearEvents(ctx context.Context, tx pgx.Tx, year, ledger string) error {
	var stale []string
	err := tx.QueryRow(ctx, `SELECT ARRAY(SELECT a.name FROM fire_year_counts c
		JOIN fire_accounts a ON a.id=c.account
		JOIN fiscal_years y ON y.id=c.opening_source_year
		LEFT JOIN fire_year_counts src ON src.year=y.id AND src.account=c.account
		WHERE c.year=$1 AND (NOT y.closed OR src.revision IS DISTINCT FROM c.opening_source_revision
		  OR src.actual IS DISTINCT FROM c.opening) ORDER BY a.name)`, year).Scan(&stale)
	if err != nil {
		return err
	}
	if len(stale) != 0 {
		return problem{409, "Review these carried opening balances before closing: " + strings.Join(stale, ", ")}
	}
	var open []string
	err = tx.QueryRow(ctx, `SELECT ARRAY(SELECT name FROM events WHERE fiscal_year=$1 AND id<>$2 AND NOT closed ORDER BY starts,name)`, year, ledger).Scan(&open)
	if err != nil {
		return err
	}
	if len(open) > 0 {
		return problem{409, "Settle and close these events first: " + strings.Join(open, ", ")}
	}
	// Older closed events may predate the current wallet and payment checks.
	rows, err := tx.Query(ctx, `SELECT e.name,c.snapshot FROM events e CROSS JOIN LATERAL
		(SELECT snapshot FROM event_closures WHERE event=e.id ORDER BY version DESC LIMIT 1) c
		WHERE e.fiscal_year=$1 AND NOT e.general_ledger`, year)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var name string
		var entries []row
		if err = rows.Scan(&name, &entries); err != nil {
			return err
		}
		if err = validateSettlement(entries); err != nil {
			return fail(name + " · " + err.Error())
		}
		if err = checkOpenPayments(entries); err != nil {
			return fail(name + " · " + err.Error())
		}
	}
	return rows.Err()
}

func closureEvidence(entries []row) []row {
	evidence := make([]row, 0, len(entries))
	for _, entry := range entries {
		switch entry.Kind {
		case "contact", "original", "attachment", "attachment-file", "import-source", "template", "organization", "dispatch":
			continue
		}
		evidence = append(evidence, entry)
	}
	return evidence
}

func checkOpenPayments(entries []row) error {
	var outlays int64
	claims := map[string]int64{}
	providers := map[string]int64{}
	for _, r := range entries {
		if r.Data.Amount == nil {
			continue
		}
		n := *r.Data.Amount
		switch r.Kind {
		case "card", "cashback":
			provider := strings.TrimSpace(r.Data.Fields["provider"])
			providers[provider] += n
		case "payout", "fee":
			providers[strings.TrimSpace(r.Data.Fields["provider"])] -= n
		case "outlay":
			outlays += n
		case "reimbursement":
			outlays -= n
		case "sponsorship":
			if r.Data.Fields["pledge"] != "Zurückgezogen" {
				claims[r.ID] += n
			}
		case "payment":
			claims[r.Data.Reference] -= n
		}
	}
	// Unnamed historical entries have no settlement group.
	for provider, balance := range providers {
		if provider != "" && balance != 0 {
			return fail("Reconcile the outstanding terminal settlement first: " + provider)
		}
	}
	if outlays != 0 {
		return fail("Settle outstanding personal advances first.")
	}
	for _, balance := range claims {
		if balance > 0 {
			return fail("Resolve outstanding receivables first.")
		}
	}
	return nil
}
