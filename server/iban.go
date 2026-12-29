package main

import (
	"context"
	"errors"
	"net/http"
	"regexp"

	"github.com/jackc/pgx/v5"
)

var ibanForm = regexp.MustCompile(`^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$`)

// The IBAN length of each EEA country, from the SWIFT IBAN registry.
var ibanLengths = map[string]int{
	"AT": 20, "BE": 16, "BG": 22, "CY": 28, "CZ": 24, "DE": 22, "DK": 18, "EE": 20, "ES": 24, "FI": 18, "FR": 27, "GR": 27,
	"HR": 21, "HU": 28, "IE": 22, "IS": 26, "IT": 27, "LI": 21, "LT": 20, "LU": 20, "LV": 21, "MT": 31, "NL": 18, "NO": 15,
	"PL": 28, "PT": 25, "RO": 24, "SE": 24, "SI": 19, "SK": 24,
}

// possibleIBAN tells whether an account number can be an IBAN as BONFIRE keeps
// it, in capitals without spaces. The page checks the same before it saves
// (web/iban.js); both follow tests/iban-vectors.json.
func possibleIBAN(iban string) bool {
	if !ibanForm.MatchString(iban) {
		return false
	}
	// 00, 01 and 99 leave the remainder of 97, 98 and 02, but are never given.
	if check := iban[2:4]; check == "00" || check == "01" || check == "99" {
		return false
	}
	if length, known := ibanLengths[iban[:2]]; known && len(iban) != length {
		return false
	}
	// The letters count from A = 10, and the number with its first four
	// characters moved to the end leaves 1 modulo 97.
	rest := 0
	for _, c := range iban[4:] + iban[:4] {
		if c >= 'A' {
			rest = (rest*100 + int(c-'A') + 10) % 97
		} else {
			rest = (rest*10 + int(c-'0')) % 97
		}
	}
	return rest == 1
}

// lastTransfer names the account the latest payment of an invoice to a contact
// went to, whichever workspace holds it: the payment form compares it with the
// one on the invoice, as a changed account is how a forged invoice shows.
func (a *app) lastTransfer(ctx context.Context, w http.ResponseWriter, r *http.Request) (any, error) {
	_, role, err := a.auth(ctx, r)
	if err != nil {
		return nil, err
	}
	if !keepsBooks(role) {
		return nil, problem{http.StatusForbidden, "Write access is required."}
	}
	contact := r.URL.Query().Get("contact")
	if !idPattern.MatchString(contact) {
		return nil, fail("Select a contact.")
	}
	var last struct {
		IBAN string `json:"iban"`
		Date string `json:"date"`
	}
	// A booking a merge could not move still names the archived duplicate.
	err = a.db.QueryRow(ctx, `WITH RECURSIVE same(id) AS (
			SELECT $1::text UNION SELECT c.id FROM directory c JOIN same ON c.data->'Fields'->>'mergedInto'=same.id)
		SELECT e.data->'Fields'->>'iban',e.data->>'Date' FROM entries e
		WHERE e.kind='expense' AND e.data->>'Method'='Überweisung'
			AND e.data->>'Contact' IN (SELECT id FROM same) AND coalesce(e.data->'Fields'->>'iban','')<>''
		-- Of several on one day the one entered last.
		ORDER BY e.data->>'Date' DESC,(SELECT min(h.id) FROM journal_history h WHERE h.event=e.event AND h.target=e.id) DESC LIMIT 1`,
		contact).Scan(&last.IBAN, &last.Date)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return nil, err
	}
	return last, nil
}
