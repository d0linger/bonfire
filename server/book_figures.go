package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"maps"
	"os"
	"os/exec"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"
)

// What the books add up to is calculated by the pages' own code, so that a check
// speaks of the figures people see: book-figures.cjs, which the build makes of
// web/balances.js. The server adds a second calculation of each balance by the
// rules it closes a book with, and the results of the events.

const bookFiguresScript = "book-figures.cjs"

// book is a workspace with its entries as its pages get them, or an approved
// period with those it covers, and what was approved of them.
type book struct {
	ID       string        `json:"-"`
	Name     string        `json:"-"`
	Year     string        `json:"-"`
	Period   bool          `json:"-"`
	Closed   bool          `json:"-"`
	Result   *int64        `json:"-"`
	General  bool          `json:"General"`
	Accounts bool          `json:"Accounts"`
	Rows     []row         `json:"Rows"`
	Approved *approvedBook `json:"Approved"`
	// yearID tells which approved periods cover its entries.
	yearID string
}

type approvedBook struct {
	Accounts bool
	Rows     []row
}

// bookSums are cents, or numbers of entries. One a page shows as still open is nil.
type bookSums map[string]*int64

// checkedBook is what a book adds up to. Only the first part is kept.
type checkedBook struct {
	ID, Name, Year  string
	General, Closed bool
	Figures         bookSums

	period   bool
	approved bookSums
	// twice is the balance by the server's rules.
	twice int64
}

// calculatedBooks are the figures of all books, with the number of the rule each
// figure follows. A release that changes one on purpose raises its number.
type calculatedBooks struct {
	Rules map[string]int
	Books []checkedBook
}

// eventResultRule is the number of the rule for an event's result, the one
// figure SQL calculates (listedEvents). See rules in web/balances.js.
const eventResultRule = 1

// bookProgram tells what calculates the figures: the release, the database's
// version and the script itself, which also tells builds without a release apart.
func bookProgram() (string, error) {
	script, err := os.ReadFile(bookFiguresScript)
	if err != nil {
		return "", err
	}
	files, err := migrations.ReadDir(".")
	if err != nil {
		return "", err
	}
	return releaseCommit + "/" + strconv.Itoa(len(files)) + "/" + digestHex(script)[:12], nil
}

// readBooks reads every workspace, and every approved period in force.
func readBooks(ctx context.Context, tx pgx.Tx) ([]book, error) {
	rows, err := tx.Query(ctx, `SELECT e.id::text,e.name,coalesce(y.name,''),coalesce(e.fiscal_year::text,''),e.general_ledger,e.closed,e.accounts,c.snapshot,coalesce(c.account_mode,e.accounts)
		FROM events e LEFT JOIN fiscal_years y ON y.id=e.fiscal_year
		LEFT JOIN LATERAL (SELECT snapshot,account_mode FROM event_closures WHERE event=e.id AND e.closed ORDER BY version DESC LIMIT 1) c ON true
		ORDER BY y.starts DESC NULLS LAST,e.general_ledger DESC,e.starts DESC,e.name,e.id`)
	if err != nil {
		return nil, err
	}
	books, err := pgx.CollectRows(rows, func(r pgx.CollectableRow) (book, error) {
		b, approved := book{Rows: []row{}}, approvedBook{}
		err := r.Scan(&b.ID, &b.Name, &b.Year, &b.yearID, &b.General, &b.Closed, &b.Accounts, &approved.Rows, &approved.Accounts)
		if approved.Rows != nil {
			b.Approved = &approved
		}
		return b, err
	})
	if err != nil {
		return nil, err
	}
	at := make(map[string]int, len(books))
	for i, b := range books {
		at[b.ID] = i
	}
	rows, err = tx.Query(ctx, "SELECT event::text,id,kind,device::text,revision,data-'PDF'-'DOCX'-'File' FROM online_settlement_entries ORDER BY event,id")
	if err != nil {
		return nil, err
	}
	var event string
	var r row
	if _, err = pgx.ForEachRow(rows, []any{&event, &r.ID, &r.Kind, &r.Device, &r.Revision, &r.Data}, func() error {
		// Those of a deleted workspace belong to no book.
		if i, ok := at[event]; ok {
			books[i].Rows = append(books[i].Rows, r)
		}
		r = row{}
		return nil
	}); err != nil {
		return nil, err
	}
	events, err := listedEvents(ctx, tx, roleAdmin, "", "", true, true)
	if err != nil {
		return nil, err
	}
	for _, e := range events {
		if i, ok := at[e.ID]; ok && e.ReceiptsCents != nil && e.PaidCents != nil {
			result := *e.ReceiptsCents - *e.PaidCents
			books[i].Result = &result
		}
	}
	periods, err := approvedPeriodBooks(ctx, tx, books)
	return append(books, periods...), err
}

// approvedPeriodBooks reads what an approved period covers as it is now: the
// entries dated in it, in the workspaces of its fiscal year, or in all where it was
// approved without one. The approval took them by the same rule, and since then
// nothing is booked, moved or removed there (protectedPeriod, checkYearSetup). Only
// bookings, income and expenses are compared, which no account mode changes.
func approvedPeriodBooks(ctx context.Context, tx pgx.Tx, books []book) ([]book, error) {
	rows, err := tx.Query(ctx, `SELECT p.id::text,coalesce(j.data->>'Label',''),coalesce(y.name,''),coalesce(p.fiscal_year::text,''),p.snapshot,p.starts::text,p.ends::text
		FROM period_closures p LEFT JOIN entries j ON j.event=p.source_event AND j.id=p.period_id
		LEFT JOIN fiscal_years y ON y.id=p.fiscal_year WHERE p.reopened_at IS NULL ORDER BY p.starts,p.id`)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(record pgx.CollectableRow) (book, error) {
		period := book{Period: true, Closed: true, Rows: []row{}, Approved: &approvedBook{}}
		var starts, ends string
		if err := record.Scan(&period.ID, &period.Name, &period.Year, &period.yearID, &period.Approved.Rows, &starts, &ends); err != nil {
			return period, err
		}
		for _, b := range books {
			if period.yearID != "" && b.yearID != period.yearID {
				continue
			}
			for _, r := range b.Rows {
				if starts <= r.Data.Date && r.Data.Date <= ends {
					period.Rows = append(period.Rows, r)
				}
			}
		}
		return period, nil
	})
}

func sameAmount(a, b *int64) bool {
	return a == nil && b == nil || a != nil && b != nil && *a == *b
}

// serverBalance adds a book up by the rules it is closed with (checkBalance).
func serverBalance(entries []row, accounts bool) (total int64) {
	standing, _ := standingBalances(entries, accounts)
	for _, r := range standing {
		for _, n := range balanceEffect(r, accounts) {
			total += n
		}
	}
	return total
}

// calculateBooks gives the figures of the books as they are in this transaction.
func calculateBooks(ctx context.Context, tx pgx.Tx) (calculatedBooks, error) {
	books, err := readBooks(ctx, tx)
	if err != nil {
		return calculatedBooks{}, err
	}
	input, err := json.Marshal(books)
	if err != nil {
		return calculatedBooks{}, err
	}
	limited, cancel := context.WithTimeout(ctx, 2*time.Minute)
	defer cancel()
	cmd := exec.CommandContext(limited, "node", "--max-old-space-size=256", bookFiguresScript)
	cmd.Env = []string{"TZ=Europe/Vienna"}
	cmd.Stdin = bytes.NewReader(input)
	output, err := cmd.Output()
	if err != nil {
		// What the script printed can quote an entry and stays out of the log.
		return calculatedBooks{}, errors.New("the figures of the books could not be calculated: " + renderFailure(limited, err))
	}
	var answer struct {
		Rules map[string]int
		Books []struct{ Figures, Approved bookSums }
	}
	if err = json.Unmarshal(output, &answer); err != nil || len(answer.Books) != len(books) || len(answer.Rules) == 0 {
		return calculatedBooks{}, errors.New("the figures of the books came back incomplete")
	}
	out := calculatedBooks{Rules: maps.Clone(answer.Rules), Books: make([]checkedBook, len(books))}
	out.Rules["result"] = eventResultRule
	for i, b := range books {
		figures := answer.Books[i].Figures
		if b.Result != nil {
			figures["result"] = b.Result
		}
		out.Books[i] = checkedBook{ID: b.ID, Name: b.Name, Year: b.Year, General: b.General, Closed: b.Closed, Figures: figures,
			period: b.Period, approved: answer.Books[i].Approved, twice: serverBalance(b.Rows, b.Accounts)}
	}
	return out, nil
}
