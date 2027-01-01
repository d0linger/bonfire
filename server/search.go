package main

import (
	"context"
	"maps"
	"net/http"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
)

// Search across every workspace an account may open: bookings by the words,
// amounts and dates of search_words.go, contacts by the same words in their
// name, group and address, and issued originals by number. It finds only what
// those workspaces show the account:
//   - Admin and Write accounts search every workspace, Read accounts the ones
//     granted to them, by the rule of the events list.
//   - A booking is found by the texts its details show: a linked entry by its
//     description, never by its key. A donation is found by the contact its
//     booking names, never by the donor assigned to it for the tax report.
//   - A contact is found where the contact list of such a workspace shows it,
//     and never by its birth date.
//   - Originals of donation documents are left out, as a workspace shows them
//     only with donor access; their donation bookings are found as bookings.
//
// The query travels in a POST body, so it stays out of addresses and the
// access logs of a proxy in front of BONFIRE, and the request log names only
// the route.
type searchQuery struct {
	Query string
}

type searchHit struct {
	Kind      string // booking, contact or original
	ID        string
	Type      string // the kind of a booking
	Label     string
	Date      string
	Amount    *int64
	Number    *int64
	Event     string
	EventName string
	General   bool
	Year      string
	YearName  string
	Found     []searchFound // where words were found that the hit's line does not show
}

// The bookings of the journal, as web/app.js lists them online, with
// receivables and outlays; without attachments and paper records.
var searchKinds = []string{"income", "expense", "refund", "deposit", "deposit-return", "transfer", "payment", "donation",
	"reimbursement", "card", "fee", "payout", "presale", "supply", "skim", "return", "cashback", "outlay", "sponsorship", "bill"}

// At most this many hits of each kind; a longer list asks for a closer search.
const searchLimit = 30

func (a *app) search(ctx context.Context, w http.ResponseWriter, r *http.Request) (any, error) {
	user, role, err := a.auth(ctx, r)
	if err != nil {
		return nil, err
	}
	var q searchQuery
	if err := read(r, &q); err != nil {
		return nil, err
	}
	text := strings.TrimSpace(q.Query)
	length := utf8.RuneCountInString(text)
	digits := text != "" && strings.Trim(text, "0123456789") == ""
	if length > 100 {
		return nil, fail("Use a shorter search.")
	}
	if length < 2 && !digits {
		return nil, fail("Enter at least two characters.")
	}
	tx, err := a.db.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	// Every booking is read, so what belongs to them is best hashed. Until the
	// database has counted an import of thousands, it takes them for a handful
	// and would compare each one with every other.
	if _, err = tx.Exec(ctx, "SET LOCAL enable_nestloop=off"); err != nil {
		return nil, err
	}
	words := searchWords(text)
	hits, more, err := searchBookings(ctx, tx, role, user, text, words, digits)
	if err != nil {
		return nil, err
	}
	// A number alone finds the original of that number and no contact.
	contacts := map[string][]searchFound{}
	if !digits {
		if contacts, err = searchContacts(ctx, tx, words); err != nil {
			return nil, err
		}
	}
	rows, err := tx.Query(ctx, searchOpen+`
		(SELECT 'original',j.id,coalesce(j.data->>'Label',''),coalesce(j.data->>'Date',''),
			(j.data->>'Number')::bigint,o.id::text,o.name,o.general_ledger,o.year,o.year_name
		FROM entries j JOIN open o ON o.id=j.event
		WHERE $4 AND j.kind='original' AND j.data->>'Number'=$3
		-- By the document profile, not by its texts, and never less strictly
		-- than privacy.go: Go reads the profile under any case of its key, the
		-- last of several, and refuses one that is no text. So a snapshot is
		-- left out when the database cannot read it as an object (one holding
		-- an escaped NUL, say), when it names a profile twice, or when that
		-- profile is no text or names a donation.
		AND CASE WHEN NOT pg_input_is_valid(coalesce(j.data->>'Note',''),'jsonb') THEN false
			WHEN jsonb_typeof((j.data->>'Note')::jsonb)<>'object' THEN false
			WHEN (SELECT count(*) FROM json_object_keys((j.data->>'Note')::json) k WHERE lower(k)='profile')>1 THEN false
			ELSE NOT EXISTS (SELECT 1 FROM jsonb_each((j.data->>'Note')::jsonb) p WHERE lower(p.key)='profile'
				AND (jsonb_typeof(p.value) NOT IN ('string','null') OR strpos(p.value#>>'{}','donation')>0)) END
		ORDER BY j.data->>'Date' DESC,j.id LIMIT $5)
		UNION ALL
		(SELECT 'contact',c.id,coalesce(c.data->>'Label',''),'',NULL::bigint,
			coalesce(v.id::text,''),coalesce(v.name,''),coalesce(v.general_ledger,false),coalesce(v.year,''),coalesce(v.year_name,'')
		FROM directory c
		-- Where its contact list shows the contact: the general cashbook, where
		-- contacts are kept, else the most recent event.
		LEFT JOIN LATERAL (SELECT o.* FROM open o
			WHERE EXISTS(SELECT 1 FROM devices d WHERE d.id=c.device AND d.event=o.id)
			OR EXISTS(SELECT 1 FROM entries j WHERE j.event=o.id AND j.data->>'Contact'=c.id AND j.kind<>'donor-link')
			ORDER BY o.general_ledger DESC,o.starts DESC,o.id LIMIT 1) v ON true
		WHERE c.id=ANY($6) AND ($1 IN ('Admin','Write') OR v.id IS NOT NULL)
		ORDER BY c.data->>'Label',c.id LIMIT $5)`,
		pgx.QueryExecModeExec, role, user, text, digits, searchLimit+1, slices.Collect(maps.Keys(contacts)))
	if err != nil {
		return nil, err
	}
	var h searchHit
	others := map[string]int{}
	if _, err = pgx.ForEachRow(rows, []any{&h.Kind, &h.ID, &h.Label, &h.Date, &h.Number, &h.Event, &h.EventName, &h.General, &h.Year, &h.YearName}, func() error {
		// Each kind brings one hit more than it shows, to tell that there are more.
		if others[h.Kind]++; others[h.Kind] > searchLimit {
			more = true
			return nil
		}
		h.Found = contacts[h.ID]
		hits = append(hits, h)
		return nil
	}); err != nil {
		return nil, err
	}
	return map[string]any{"hits": hits, "more": more}, nil
}

// searchOpen names the workspaces of the account in $2 with the role in $1,
// with their fiscal years. The queries are planned anew each time, for as many
// bookings as there are.
const searchOpen = `WITH open AS (
	SELECT e.id,e.name,e.general_ledger,e.closed,coalesce(y.id::text,'') AS year,coalesce(y.name,'') AS year_name,
		coalesce(y.starts,e.starts) AS starts
	FROM events e LEFT JOIN fiscal_years y ON y.id=e.fiscal_year
	WHERE $1 IN ('Admin','Write') OR e.id IN (SELECT event FROM grants_event WHERE username=$2))`

// searchContacts gives the contacts that hold every word, each with where a
// word was found that its name does not hold.
func searchContacts(ctx context.Context, tx pgx.Tx, words []searchWord) (map[string][]searchFound, error) {
	rows, err := tx.Query(ctx, "SELECT id,coalesce(data->>'Label',''),coalesce(data->>'Category',''),coalesce(data->>'Address','') FROM directory")
	if err != nil {
		return nil, err
	}
	contacts := map[string][]searchFound{}
	var id string
	var contact searchBooking
	_, err = pgx.ForEachRow(rows, []any{&id, &contact.Label, &contact.Group, &contact.Address}, func() error {
		if found, ok := contact.find(words); ok {
			contacts[id] = found
		}
		return nil
	})
	return contacts, err
}

// searchBookings gives the newest bookings that hold every word. A number
// alone puts the booking whose reference or receipt it is before those that
// hold it otherwise.
func searchBookings(ctx context.Context, tx pgx.Tx, role, user, text string, words []searchWord, digits bool) (hits []searchHit, more bool, err error) {
	// An imported booking keeps the key of its source and a remark of the
	// import, which its details do not show as its own. A payment names no
	// contact: it is that of the receivable it pays.
	rows, err := tx.Query(ctx, searchOpen+`
		SELECT j.id,j.kind,coalesce(j.data->>'Label',''),coalesce(j.data->>'Date',''),(j.data->>'Amount')::bigint,
			coalesce(j.data->>'Category',''),coalesce(j.data->'Fields'->>'payer',''),coalesce(j.data->'Fields'->>'issuer',''),
			coalesce(c.data->>'Label',''),coalesce(b.data->>'Label',''),
			CASE WHEN i.source THEN '' ELSE coalesce(l.data->>'Label',j.data->>'Reference','') END,
			coalesce(j.data->'Fields'->>'receipt',''),CASE WHEN i.source AND j.revision=1 THEN '' ELSE coalesce(j.data->>'Note','') END,
			o.id::text,o.name,o.general_ledger,o.year,o.year_name
		FROM entries j JOIN open o ON o.id=j.event
		CROSS JOIN LATERAL (SELECT j.id LIKE 'import:%' AND j.kind IN ('income','expense') AS source) i
		LEFT JOIN entries l ON l.event=j.event AND l.id=j.data->>'Reference'
		LEFT JOIN entries b ON b.event=j.event AND b.id=j.data->>'Bar'
		LEFT JOIN directory c ON c.id=coalesce(nullif(j.data->>'Contact',''),CASE WHEN l.kind='sponsorship' THEN l.data->>'Contact' END)
		WHERE j.kind=ANY($3) AND j.data->>'Amount' IS NOT NULL
		ORDER BY j.data->>'Date' DESC,j.id`, pgx.QueryExecModeExec, role, user, searchKinds)
	if err != nil {
		return nil, false, err
	}
	defer rows.Close()
	hits = []searchHit{}
	var rest []searchHit
	for rows.Next() {
		h, b := searchHit{Kind: "booking"}, searchBooking{}
		if err = rows.Scan(&h.ID, &h.Type, &b.Label, &b.Date, &b.Amount, &b.Category, &b.Payer, &b.Issuer, &b.Contact, &b.Bar,
			&b.Reference, &b.Receipt, &b.Note, &h.Event, &h.EventName, &h.General, &h.Year, &h.YearName); err != nil {
			return nil, false, err
		}
		found, ok := b.find(words)
		if !ok {
			continue
		}
		h.Label, h.Date, h.Amount, h.Found = b.Label, b.Date, b.Amount, found
		if digits && b.Reference != text && b.Receipt != text {
			// Below the exact ones, which may still follow.
			if len(rest) <= searchLimit {
				rest = append(rest, h)
			}
			continue
		}
		if hits = append(hits, h); len(hits) > searchLimit {
			break
		}
	}
	rows.Close()
	if err = rows.Err(); err != nil {
		return nil, false, err
	}
	hits = append(hits, rest...)
	if len(hits) > searchLimit {
		return hits[:searchLimit], true, nil
	}
	return hits, false, nil
}
