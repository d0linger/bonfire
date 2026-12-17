package main

import (
	"context"
	"net/http"
	"strings"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
)

// Search across every workspace an account may open: bookings by description,
// date, reference or category, contacts by name or address, and issued
// originals by number. It finds only what those workspaces show the account:
//   - Admin and Write accounts search every workspace, Read accounts the ones
//     granted to them, by the rule of the events list.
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
	// A bare number finds that reference, receipt or original number exactly,
	// as the booking search of an event does, so 12 does not also find 112.
	rows, err := tx.Query(ctx, `WITH open AS (
			SELECT e.id,e.name,e.general_ledger,coalesce(y.id::text,'') AS year,coalesce(y.name,'') AS year_name,
				coalesce(y.starts,e.starts) AS starts
			FROM events e LEFT JOIN fiscal_years y ON y.id=e.fiscal_year
			WHERE $1 IN ('Admin','Write') OR e.id IN (SELECT event FROM grants_event WHERE username=$2))
		(SELECT 'booking',j.id,j.kind,coalesce(j.data->>'Label',''),coalesce(j.data->>'Date',''),
			(j.data->>'Amount')::bigint,NULL::bigint,o.id::text,o.name,o.general_ledger,o.year,o.year_name
		FROM entries j JOIN open o ON o.id=j.event
		WHERE j.kind=ANY($4) AND j.data->>'Amount' IS NOT NULL
		AND CASE WHEN $5 THEN j.data->>'Reference'=$3 OR j.data->'Fields'->>'receipt'=$3
			ELSE strpos(lower(concat_ws(' ',j.data->>'Label',j.data->>'Date',j.data->>'Reference',
				j.data->'Fields'->>'receipt',j.data->>'Category')),lower($3))>0 END
		ORDER BY j.data->>'Date' DESC,j.id LIMIT $6)
		UNION ALL
		(SELECT 'original',j.id,'',coalesce(j.data->>'Label',''),coalesce(j.data->>'Date',''),
			NULL::bigint,(j.data->>'Number')::bigint,o.id::text,o.name,o.general_ledger,o.year,o.year_name
		FROM entries j JOIN open o ON o.id=j.event
		WHERE $5 AND j.kind='original' AND j.data->>'Number'=$3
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
		ORDER BY j.data->>'Date' DESC,j.id LIMIT $6)
		UNION ALL
		(SELECT 'contact',c.id,'',coalesce(c.data->>'Label',''),'',NULL::bigint,NULL::bigint,
			coalesce(v.id::text,''),coalesce(v.name,''),coalesce(v.general_ledger,false),coalesce(v.year,''),coalesce(v.year_name,'')
		FROM directory c
		-- Where its contact list shows the contact: the general cashbook, where
		-- contacts are kept, else the most recent event.
		LEFT JOIN LATERAL (SELECT o.* FROM open o
			WHERE EXISTS(SELECT 1 FROM devices d WHERE d.id=c.device AND d.event=o.id)
			OR EXISTS(SELECT 1 FROM entries j WHERE j.event=o.id AND j.data->>'Contact'=c.id AND j.kind<>'donor-link')
			ORDER BY o.general_ledger DESC,o.starts DESC,o.id LIMIT 1) v ON true
		WHERE NOT $5 AND strpos(lower(concat_ws(' ',c.data->>'Label',c.data->>'Address')),lower($3))>0
		AND ($1 IN ('Admin','Write') OR v.id IS NOT NULL)
		ORDER BY c.data->>'Label',c.id LIMIT $6)`,
		role, user, text, searchKinds, digits, searchLimit+1)
	if err != nil {
		return nil, err
	}
	hits, err := pgx.CollectRows(rows, pgx.RowToStructByPos[searchHit])
	if err != nil {
		return nil, err
	}
	// Each kind brings one hit more than it shows, to tell that there are more.
	counts := map[string]int{}
	more := false
	shown := make([]searchHit, 0, len(hits))
	for _, h := range hits {
		if counts[h.Kind]++; counts[h.Kind] > searchLimit {
			more = true
			continue
		}
		shown = append(shown, h)
	}
	return map[string]any{"hits": shown, "more": more}, nil
}
