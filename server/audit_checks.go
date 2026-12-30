package main

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"slices"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"
)

// Each line of the audit log is sealed into one of two chains. A check computes
// them again, every Sunday at 04:00 in Vienna and when an administrator asks, and
// keeps what it found. It only reads the log, so nobody who enters something
// waits for it.
const (
	auditCheckLimit = 10 * time.Minute
	// auditCheckRetry is how long a weekly check that could not be completed waits.
	auditCheckRetry = 6 * time.Hour
)

// auditChainCheck is what a check found in one chain. First is the line that does
// not match, or the first one behind a gap; it is zero where lines are missing at
// the end. Digest seals the last line.
type auditChainCheck struct {
	Lane    string
	Entries int64
	OK      bool
	First   int64
	Digest  string `json:",omitempty"`
}

// verifyAuditChains compares, in one snapshot, every line with its seal, the seals
// with their order and with the recorded end, and that end with the one of the
// last check that found the log intact.
func verifyAuditChains(ctx context.Context, tx pgx.Tx) ([]auditChainCheck, error) {
	rows, err := tx.Query(ctx, `WITH links AS (
	  SELECT s.*,lag(s.digest,1,''::bytea) OVER chain AS previous,row_number() OVER chain AS expected
	  FROM audit_seals s WINDOW chain AS (PARTITION BY s.lane ORDER BY s.position)
	), lines AS (
	  -- One sealed in a chain of its own is listed where it belongs and does not match.
	  SELECT CASE WHEN l.lane IN ('Betrieb','Finanzen') THEN l.lane WHEN a.event IS NULL THEN 'Betrieb' ELSE 'Finanzen' END AS lane,
	    l.audit_id,(l.position=l.expected
	    AND l.digest=audit_row_hash(l.previous,l.lane,l.position,a,l.history_limit,l.has_operation)
	    AND l.lane=CASE WHEN a.event IS NULL THEN 'Betrieb' ELSE 'Finanzen' END) IS TRUE AS matches
	  FROM links l LEFT JOIN audit a ON a.id=l.audit_id
	  -- A line without a seal came in past the log.
	  UNION ALL SELECT CASE WHEN a.event IS NULL THEN 'Betrieb' ELSE 'Finanzen' END,a.id,false
	  FROM audit a WHERE NOT EXISTS(SELECT FROM audit_seals s WHERE s.audit_id=a.id)
	), kept AS (
	  SELECT c.* FROM jsonb_to_recordset((SELECT chains FROM audit_checks WHERE outcome='intact' ORDER BY id DESC LIMIT 1))
	    AS c("Lane" text,"Entries" bigint,"Digest" text)
	)
	SELECT n.name,coalesce(h.position,0),coalesce(h.position=count(l.audit_id) AND coalesce(bool_and(l.matches),true)
	    AND h.digest=coalesce((SELECT s.digest FROM audit_seals s WHERE s.lane=n.lane ORDER BY s.position DESC LIMIT 1),''::bytea)
	    AND NOT EXISTS(SELECT FROM kept k WHERE k."Lane"=n.name AND k."Entries">0 AND NOT EXISTS(SELECT FROM audit_seals s
	      WHERE s.lane=n.lane AND s.position=k."Entries" AND encode(s.digest,'hex')=k."Digest")),false),
	  coalesce(min(l.audit_id) FILTER (WHERE NOT l.matches),0),coalesce(encode(h.digest,'hex'),'')
	  FROM (VALUES('Betrieb','Operations'),('Finanzen','Finance')) n(lane,name)
	  LEFT JOIN audit_chain_heads h ON h.lane=n.lane LEFT JOIN lines l ON l.lane=n.lane
	  GROUP BY n.lane,n.name,h.position,h.digest ORDER BY n.lane`)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[auditChainCheck])
}

// auditCheckFree says whether no other check runs, also in a second instance, and
// keeps others out until tx ends: so the latest result is also the one that read
// the log last.
func auditCheckFree(ctx context.Context, tx pgx.Tx) (free bool, err error) {
	err = tx.QueryRow(ctx, "SELECT pg_try_advisory_xact_lock(hashtextextended('audit-check',0))").Scan(&free)
	return free, err
}

// checkAuditLog runs a check and keeps what it found, by the account that asked
// for it or, without one, as the weekly check.
func checkAuditLog(ctx context.Context, tx pgx.Tx, by string, at time.Time) (string, []auditChainCheck, error) {
	chains, err := verifyAuditChains(ctx, tx)
	if err != nil {
		return "", nil, err
	}
	outcome := "intact"
	if slices.ContainsFunc(chains, func(c auditChainCheck) bool { return !c.OK }) {
		outcome = "broken"
		log.Print("The audit log does not match its seals: lines were altered or are missing")
	}
	_, err = tx.Exec(ctx, "INSERT INTO audit_checks(at,username,outcome,chains) VALUES($1,nullif($2,''),$3,$4)", at, by, outcome, chains)
	return outcome, chains, err
}

// auditCheckTurn is when the weekly check last had its turn, Sunday at 04:00 in
// Vienna. The clocks change earlier that day, so the hour is there once each time.
func auditCheckTurn(now time.Time) time.Time {
	day := now.In(viennaZone())
	turn := time.Date(day.Year(), day.Month(), day.Day()-int(day.Weekday()), 4, 0, 0, 0, day.Location())
	if turn.After(now) {
		turn = turn.AddDate(0, 0, -7)
	}
	return turn
}

// maintainAuditChecks makes up a check that was missed, as the app did not run or
// its release is new, within a minute.
func (a *app) maintainAuditChecks(ctx context.Context) {
	tick := time.NewTicker(time.Minute)
	defer tick.Stop()
	for {
		if err := a.weeklyAuditCheck(ctx, time.Now()); err != nil && ctx.Err() == nil {
			log.Printf("check of the audit log failed (%T)", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}

// weeklyAuditCheck checks the log if this week's turn passed without a result.
func (a *app) weeklyAuditCheck(ctx context.Context, now time.Time) error {
	limited, cancel := context.WithTimeout(ctx, auditCheckLimit)
	defer cancel()
	tx, err := a.db.Begin(limited)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	// While another check runs, this one waits for its next minute.
	if free, err := auditCheckFree(limited, tx); err != nil || !free {
		return err
	}
	// A row from the future comes from a clock that was wrong and counts for nothing. A
	// check that is due takes its place in the list now: should it come to no end, the
	// note of that is written later, but stands below what another check found by then.
	var place *int64
	err = tx.QueryRow(limited, `SELECT CASE WHEN NOT EXISTS(SELECT FROM audit_checks WHERE username IS NULL AND at<=$1
		AND CASE outcome WHEN 'unfinished' THEN at>$2 ELSE at>=$3 END) THEN nextval(pg_get_serial_sequence('audit_checks','id')) END`,
		now, now.Add(-auditCheckRetry), auditCheckTurn(now)).Scan(&place)
	if err != nil || place == nil {
		return err
	}
	// A request has less time than this check may take.
	if _, err = tx.Exec(limited, "SELECT set_config('statement_timeout',$1,true)", strconv.FormatInt(auditCheckLimit.Milliseconds(), 10)); err == nil {
		_, _, err = checkAuditLog(limited, tx, "", now)
	}
	if err == nil {
		err = tx.Commit(limited)
	}
	if err != nil {
		// What stopped it may last: the pages say so, and the next attempt waits.
		// An app that is stopping notes nothing; its next start makes the check up.
		_ = tx.Rollback(ctx)
		_, kept := a.db.Exec(ctx, "INSERT INTO audit_checks(id,at,outcome) OVERRIDING SYSTEM VALUE VALUES($1,$2,'unfinished')", *place, now)
		err = errors.Join(err, kept)
	}
	return err
}

// startAuditCheck is the check an administrator asks for.
func (a *app) startAuditCheck(ctx context.Context, w http.ResponseWriter, r *http.Request) (any, error) {
	user, _, err := a.auditAccess(ctx, r, false)
	if err != nil {
		return nil, err
	}
	tx, err := a.db.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	if free, err := auditCheckFree(ctx, tx); err != nil {
		return nil, err
	} else if !free {
		return nil, problem{409, "The audit log is being checked already. Try again in a moment."}
	}
	at := time.Now().UTC()
	outcome, chains, err := checkAuditLog(ctx, tx, user, at)
	if err != nil {
		return nil, err
	}
	for i := range chains {
		chains[i].Digest = ""
	}
	return map[string]any{"At": at, "Outcome": outcome, "Chains": chains}, tx.Commit(ctx)
}

// keptAuditCheck is a check as the pages list it; By is empty for a weekly one.
type keptAuditCheck struct {
	At      time.Time
	By      string
	Outcome string
	Chains  json.RawMessage
}

// auditChecks lists the checks of about a year, the newest first. The last
// completed one is among them, however many could not be completed since: what it
// found holds until a later one finds the log intact.
func (a *app) auditChecks(ctx context.Context, w http.ResponseWriter, r *http.Request) (any, error) {
	if _, _, err := a.auditAccess(ctx, r, false); err != nil {
		return nil, err
	}
	rows, err := a.db.Query(ctx, `SELECT k.at,coalesce(`+accountLabel+`,''),k.outcome,
		coalesce((SELECT jsonb_agg(c-'Digest') FROM jsonb_array_elements(k.chains) c),'[]')
		FROM audit_checks k LEFT JOIN users u ON u.name=k.username
		WHERE k.id IN ((SELECT id FROM audit_checks ORDER BY id DESC LIMIT 53)
			UNION (SELECT id FROM audit_checks WHERE outcome<>'unfinished' ORDER BY id DESC LIMIT 1))
		ORDER BY k.id DESC`)
	if err != nil {
		return nil, err
	}
	checks, err := pgx.CollectRows(rows, pgx.RowToStructByPos[keptAuditCheck])
	return map[string]any{"checks": checks}, err
}
