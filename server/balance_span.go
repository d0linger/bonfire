package main

import (
	"cmp"
	"slices"
)

// A period closing needs an opening and an observed balance of its own, so a
// year or an event closed in parts holds several for the same account. The
// first opening balance and the last observed one stand for the whole span.
// Those within it repeat what the book holds on their day and add nothing. The
// web follows the same rule (standingBalances in domain.js), and so do the
// queries that read the observed balances out of a closing.
type balanceSpan map[string]*recordedDays

type recordedDays struct {
	opening, observed  string // the earliest day of each kind
	last               string // the latest observed balance
	opened, hasBalance bool
}

func (s balanceSpan) add(kind, account, day string) {
	if kind != "opening" && kind != "actual" {
		return
	}
	d := s[account]
	if d == nil {
		d = &recordedDays{}
		s[account] = d
	}
	if kind == "opening" {
		if !d.opened || day < d.opening {
			d.opening = day
		}
		d.opened = true
		return
	}
	if !d.hasBalance || day < d.observed {
		d.observed = day
	}
	d.last, d.hasBalance = max(d.last, day), true
}

// within tells whether a balance only repeats the book balance of its day: an
// opening after an earlier opening or observed balance of the account, or an
// observed balance before a later one. Two of the same day both stand.
func (s balanceSpan) within(kind, account, day string) bool {
	d := s[account]
	switch {
	case d == nil:
		return false
	case kind == "opening":
		return day > d.opening || d.hasBalance && day > d.observed
	case kind == "actual":
		return day < d.last
	}
	return false
}

// balanceAccount names the account a balance belongs to. Without account
// assignment there is one for the whole workspace, whatever its text says.
func balanceAccount(v data, accounts bool) string {
	if accounts {
		return v.Account
	}
	return "Gesamt"
}

// standingBalances sets the balances recorded within the span, the earliest
// first, apart from the records that make up the book balance.
func standingBalances(entries []row, accounts bool) (standing, within []row) {
	span := balanceSpan{}
	for _, r := range entries {
		if r.Data.Amount != nil {
			span.add(r.Kind, balanceAccount(r.Data, accounts), r.Data.Date)
		}
	}
	for _, r := range entries {
		if r.Data.Amount != nil && span.within(r.Kind, balanceAccount(r.Data, accounts), r.Data.Date) {
			within = append(within, r)
		} else {
			standing = append(standing, r)
		}
	}
	slices.SortStableFunc(within, func(a, b row) int { return cmp.Compare(a.Data.Date, b.Data.Date) })
	return standing, within
}

// balanceEffect gives what a record adds to the book balance of each account.
func balanceEffect(r row, accounts bool) map[string]int64 {
	v := r.Data
	if v.Amount == nil {
		return nil
	}
	account, n := balanceAccount(v, accounts), *v.Amount
	switch r.Kind {
	case "opening", "income", "payment", "donation", "presale", "card", "deposit":
		return map[string]int64{account: n}
	case "expense", "reimbursement", "fee", "deposit-return", "refund":
		return map[string]int64{account: -n}
	case "transfer", "return", "skim", "supply", "payout", "cashback":
		if accounts {
			effect := map[string]int64{account: -n}
			effect[v.To] += n
			return effect
		}
	}
	return nil
}

// repeatsBook compares a balance recorded within the span with the book balance
// of its day: an opening with the one before that day, an observed balance with
// the one at its end. Two that agree with it on one day add nothing either, and
// the cashbook could not remove one of them.
func repeatsBook(standing []row, r row, accounts bool) bool {
	account := balanceAccount(r.Data, accounts)
	var book int64
	for _, posting := range standing {
		if posting.Data.Date < r.Data.Date || r.Kind == "actual" && posting.Data.Date == r.Data.Date {
			book += balanceEffect(posting, accounts)[account]
		}
	}
	return book == *r.Data.Amount
}

// checkRepeatedBalances names the first balance within the span that differs
// from the book balance of its day.
func checkRepeatedBalances(standing, within []row, accounts bool) error {
	for _, r := range within {
		if !repeatsBook(standing, r, accounts) {
			return fail("Correct this recorded balance first; it differs from the book balance of its day: " + r.Data.Label + " · " + r.Data.Date)
		}
	}
	return nil
}
