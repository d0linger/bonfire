package main

import (
	"context"
	"errors"
	"net/http"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"
)

// Each person sees who signed in to their account and who tried to, with the
// kind of device (migrations/079.sql). Administrators find the same moments in
// the audit log, which leaves the device out.

// refusedFor is what was wrong with an attempt: the password, or what follows
// it, and then whoever tried has the password.
func refusedFor(err error) string {
	switch {
	case errors.Is(err, stepOverdue):
		return "step"
	case errors.Is(err, wrongCode):
		return "code"
	}
	return "password"
}

// signIns are those of one day with the same device, or the attempts that had
// the same thing wrong as well: a session ends after a while without work, so a
// day has several, and whoever tries all night takes one line of the list.
type signIns struct {
	First, Last time.Time
	Times       int
	Browser     string
	// Refused says what was wrong, and is empty for sign-ins.
	Refused string
	// Current: one of them opened the session that asks.
	Current bool
}

// Of sign-ins and of attempts there are as many lines, so neither pushes the
// other off the page.
const listedSignIns = 30

// readSignIns gives both in one list, the latest first.
func readSignIns(ctx context.Context, tx pgx.Tx, account, session string) ([]signIns, error) {
	rows, err := tx.Query(ctx, `SELECT first,last,times,browser,refused,current FROM (
			SELECT min(at) AS first,max(at) AS last,count(*) AS times,browser,refused,coalesce(bool_or(session::text=$2),false) AS current,
				row_number() OVER (PARTITION BY refused='' ORDER BY max(at) DESC) AS place
			FROM sign_ins WHERE username=$1 GROUP BY (at AT TIME ZONE 'Europe/Vienna')::date,browser,refused) days
		WHERE place<=$3 ORDER BY last DESC,first DESC`, account, session, listedSignIns)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[signIns])
}

// attempts are the refused ones a person is told about until they say that they
// know of them, or the account has a new password.
type attempts struct {
	// Many stands for a hundred and more.
	Count int
	Many  bool
	// Until is the last of them, and Why what was wrong with that one; Alike
	// says that it was so each time.
	Until       int64
	First, Last time.Time
	Why         string
	Alike       bool
	// Known counts those with the right password.
	Known int
	// Devices names the kinds of device they came from, the latest first.
	Devices []string
}

// readAttempts leaves out a person's own slips: after those they signed in
// within ten minutes with the same kind of browser, in this very session or
// with one they had used before. Where the password was right already, within
// two, as somebody else who knows it matters most. The list names them all the
// same.
func readAttempts(ctx context.Context, db authDB, account string, r *http.Request) (*attempts, error) {
	cookie, err := r.Cookie("bonfire_session")
	if err != nil {
		// A program with a password has nobody to tell.
		return nil, nil
	}
	const most = 100
	var told attempts
	var browsers []string
	err = db.QueryRow(ctx, `SELECT count(*),count(*)=$3,max(id),min(at),max(at),(array_agg(refused ORDER BY id DESC))[1],count(DISTINCT refused)=1,count(*) FILTER (WHERE refused IN ('code','step')),array_agg(browser ORDER BY id DESC)
		FROM (SELECT t.id,t.at,t.refused,t.browser FROM sign_ins t WHERE t.username=$1 AND t.refused<>'' AND NOT t.seen AND NOT EXISTS(
			SELECT FROM sign_ins own WHERE own.username=$1 AND own.refused='' AND own.browser=t.browser AND own.at BETWEEN t.at AND t.at+CASE WHEN t.refused IN ('code','step') THEN interval '2 minutes' ELSE interval '10 minutes' END
			AND (own.session=(SELECT public_id FROM sessions WHERE token=$2) OR EXISTS(
				SELECT FROM sign_ins earlier WHERE earlier.username=$1 AND earlier.refused='' AND earlier.browser=t.browser AND earlier.at<t.at)))
			ORDER BY t.id DESC LIMIT $3) told HAVING count(*)>0`, account, hash(cookie.Value), most).
		Scan(&told.Count, &told.Many, &told.Until, &told.First, &told.Last, &told.Why, &told.Alike, &told.Known, &browsers)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	for _, browser := range browsers {
		if browser != "" && !slices.Contains(told.Devices, browser) {
			told.Devices = append(told.Devices, browser)
		}
	}
	return &told, err
}

// knowAttempts notes that the person knows of the attempts they were told
// about; one that came in meanwhile is told all the same.
func (a *app) knowAttempts(ctx context.Context, _ http.ResponseWriter, r *http.Request) (any, error) {
	user, _, err := a.auth(ctx, r)
	if err != nil {
		return nil, err
	}
	var q struct{ Until int64 }
	if err = read(r, &q); err != nil {
		return nil, err
	}
	_, err = a.db.Exec(ctx, "UPDATE sign_ins SET seen=true WHERE username=$1 AND id<=$2 AND refused<>'' AND NOT seen", user, q.Until)
	return true, err
}

// pruneSignIns ends the list after 90 days and with the account, as the privacy
// notes say: an attempt refused at the moment of a deletion may be noted after it.
func (a *app) pruneSignIns(ctx context.Context) error {
	_, err := a.db.Exec(ctx, `DELETE FROM sign_ins s WHERE s.at<now()-interval '90 days'
		OR EXISTS(SELECT FROM users u WHERE u.name=s.username AND u.deleted_at IS NOT NULL)`)
	return err
}
