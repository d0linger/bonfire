package main

import (
	"context"
	"regexp"
	"strings"

	"github.com/jackc/pgx/v5"
)

// Journal imports identify a file row; historical workbooks identify a sheet and cell.
var importLocation = regexp.MustCompile(`^import:([0-9a-f]{64}):(?:([1-9][0-9]*)|[0-9]+-([A-Z]{1,3}[1-9][0-9]*))$`)

// The historical source remains attached across revisions, including writes from
// older clients that did not send a sheet or cell when correcting a booking.
func preserveImport(ctx context.Context, tx pgx.Tx, event string, o *op) error {
	var stored data
	var note *string
	err := tx.QueryRow(ctx, `SELECT j.data,coalesce(j.data->>'ImportNote',
		(SELECT h.data->>'Note' FROM journal_history h WHERE h.event=j.event AND h.target=j.id
		 AND h.direction=1 AND h.revision=1 ORDER BY h.id LIMIT 1),CASE WHEN j.revision=1 THEN j.data->>'Note' END)
		FROM entries j WHERE j.event=$1 AND j.id=$2`, event, o.Target).Scan(&stored, &note)
	if err != nil {
		return err
	}
	v := &o.Data
	if v.Reference != "" && v.Reference != stored.Reference {
		return fail("The import source is protected. Keep the original file reference.")
	}
	if v.ImportNote != nil && (note == nil || *v.ImportNote != *note) {
		return fail("The original import note is protected. Enter your explanation as the correction reason.")
	}
	v.Reference, v.ImportNote = stored.Reference, note
	if v.Fields == nil {
		v.Fields = map[string]string{}
	}
	for _, key := range []string{"sheet", "cell", "original", "dateOrigin", "sourceColumn", "bankMark", "bankLegacy"} {
		value, present := stored.Fields[key]
		if incoming, ok := v.Fields[key]; ok && (!present || incoming != value) {
			return fail("The source field " + key + " is protected. Keep its recorded value.")
		}
		if present {
			v.Fields[key] = value
		}
	}
	return nil
}

// preserveBankLine keeps the bank line a match or a skip stands for through a
// correction: its marks and account cannot be changed, dropped or added, or
// the line would be free for another statement while it is still recorded.
func preserveBankLine(ctx context.Context, tx pgx.Tx, event string, o *op) error {
	var stored map[string]string
	if err := tx.QueryRow(ctx, `SELECT coalesce(data->'Fields','{}'::jsonb) FROM entries WHERE event=$1 AND id=$2`, event, o.Target).Scan(&stored); err != nil {
		return err
	}
	if o.Data.Fields == nil {
		o.Data.Fields = map[string]string{}
	}
	for _, key := range []string{"bankMark", "bankAccount", "bankLegacy"} {
		value, present := stored[key]
		if incoming, ok := o.Data.Fields[key]; ok && (!present || incoming != value) {
			return problem{422, "The source field " + key + " is protected. Keep its recorded value."}
		}
		if present {
			o.Data.Fields[key] = value
		}
	}
	return nil
}

func importReference(ctx context.Context, tx pgx.Tx, event string, o op) (bool, error) {
	parts := importLocation.FindStringSubmatch(o.Target)
	if len(parts) == 0 || (o.Kind != "income" && o.Kind != "expense") || o.Data.Reference != "source:"+parts[1] || strings.TrimSpace(o.Data.Note) == "" {
		return false, nil
	}
	// A row number comes from a journal or a bank statement, a cell from a
	// historical workbook.
	cell, roles := parts[2], []string{"Journal", "Bank"}
	if parts[3] != "" {
		cell, roles = parts[3], []string{"D1"}
	}
	if o.Data.Fields["cell"] != cell || strings.TrimSpace(o.Data.Fields["sheet"]) == "" {
		return false, nil
	}
	// A source location can be approved in only one workspace, including concurrent imports.
	if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock(hashtextextended($1,0))", o.Target); err != nil {
		return false, err
	}
	var role string
	var elsewhere bool
	err := tx.QueryRow(ctx, `SELECT coalesce((SELECT data->>'Status' FROM entries WHERE event=$1 AND id=$2 AND kind='import-source' AND data->>'Status'=ANY($3)),''),
 EXISTS(SELECT 1 FROM entries WHERE event<>$1 AND id=$4)`, event, o.Data.Reference, roles, o.Target).Scan(&role, &elsewhere)
	allowed := role != "" && !elsewhere
	if err != nil || !allowed || o.Base > 0 {
		return allowed, err
	}
	// A bank line is recorded under its mark, so that a later statement
	// covering the same days finds it.
	if role == "Bank" && strings.TrimSpace(o.Data.Fields["bankMark"]) == "" {
		return false, nil
	}
	return bankLineFree(ctx, tx, event, o)
}

// bankLineFree tells whether a bank statement line is still unrecorded in
// this workspace. Two statements covering the same days carry the same line
// under different sources; its mark, the bank's reference or a hash of the
// line, is the same in both. A line already imported, matched to a booking or
// skipped from another statement is not recorded again, also when both
// statements are handled at the same time: imports, matches and skips take
// the same lock. Nor is one that was settled in a comparison (compareBank),
// which holds the workspace as every change does.
//
// With accounts, a line also brings the mark it had before the cashbook kept
// them, bankLegacy: a line recorded then is found under it. It is compared
// with recorded marks only, so two accounts' lines never meet in it.
func bankLineFree(ctx context.Context, tx pgx.Tx, event string, o op) (bool, error) {
	mark := o.Data.Fields["bankMark"]
	if mark == "" {
		return true, nil
	}
	marks := []string{mark}
	if legacy := o.Data.Fields["bankLegacy"]; legacy != "" && legacy != mark {
		marks = append(marks, legacy)
	}
	for _, m := range marks {
		if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock(hashtextextended($1,0))", "bank:"+event+":"+m); err != nil {
			return false, err
		}
	}
	// A line sent with the old mark alone is found under the mark it had then.
	var taken bool
	err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM entries WHERE event=$1 AND id<>$2
 AND (data->'Fields'->>'bankMark'=ANY($3) OR data->'Fields'->>'bankLegacy'=$4) AND NOT coalesce((data->>'Retired')::boolean,false))
 OR EXISTS(SELECT FROM bank_lines WHERE event=$1 AND mark=ANY($3))`, event, o.Target, marks, mark).Scan(&taken)
	return !taken, err
}

// bookingUnmatched tells whether a booking a bank line is matched to has no
// bank line of the same account yet. Two tabs can each match a different line
// to one booking; the second is refused here, under a lock per booking. The
// other account of a transfer still matches its own side; a match recorded
// without an account, before the cashbook kept them, holds the booking on
// every account, as the browser counts it. A match recorded under the word a
// bank writes for a missing reference names no line and holds no booking. A
// correction cannot move a match onto a booking another line holds; one that
// leaves it at its booking takes nothing.
func bookingUnmatched(ctx context.Context, tx pgx.Tx, event string, o op) (bool, error) {
	account := o.Data.Fields["bankAccount"]
	if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock(hashtextextended($1,0))", "bank-match:"+event+":"+o.Data.Reference); err != nil {
		return false, err
	}
	var taken bool
	err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM entries b WHERE b.event=$1 AND b.id=$3 AND b.kind<>'source-question')
 AND NOT EXISTS(SELECT 1 FROM entries WHERE event=$1 AND id=$2 AND data->>'Reference'=$3 AND NOT coalesce((data->>'Retired')::boolean,false))
 AND EXISTS(SELECT 1 FROM entries WHERE event=$1 AND id<>$2 AND kind='source-question' AND data->>'Reference'=$3
 AND coalesce(data->'Fields'->>'bankMark','')<>'' AND upper(data->'Fields'->>'bankMark')<>upper('ref:'||coalesce(nullif(data->'Fields'->>'bankAccount','')||':','')||'NOTPROVIDED')
 AND ($4='' OR coalesce(data->'Fields'->>'bankAccount','') IN ('',$4))
 AND NOT coalesce((data->>'Retired')::boolean,false))`, event, o.Target, o.Data.Reference, account).Scan(&taken)
	return !taken, err
}
