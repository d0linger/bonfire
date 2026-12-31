package main

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"slices"

	"github.com/jackc/pgx/v5"
)

// A restore replaces everything entered after the backup. Before it, BONFIRE
// names what that takes away, by what the audit log holds behind the archive's end.

// lostKinds are the entries it names: the bookings, and what was counted in the
// wallets, which nobody can count again afterwards.
var lostKinds = append(slices.Clone(bookingKinds), "opening", "count")

// lostEntry is an entry as it is now. State says what a restore makes of it: one
// entered since is "missing" afterwards, one "changed" since is again as it was,
// and one deleted since is "back".
type lostEntry struct {
	State, ID, Kind, Workspace string
	General                    bool
	Data                       data
	// Names are those of what the entry refers to by an ID.
	Names    map[string]string
	Receipts int
}

type restoreLosses struct {
	// Known is false where the log does not go on from the archive's, as after a
	// restore of other books: nobody can tell then. Entered says whether anything
	// was entered since, listed here or not.
	Known, Entered bool
	Entries        []lostEntry
	Receipts       []waitingReceipt
}

// backupLosses lists for an administrator what the restore of the archive tested last takes away.
func (a *app) backupLosses(ctx context.Context, _ http.ResponseWriter, r *http.Request) (any, error) {
	if _, _, err := a.auditAccess(ctx, r, false); err != nil {
		return nil, err
	}
	tested, err := testedArchive(ctx)
	if err != nil {
		return nil, err
	}
	if tested == nil || tested.Hash != r.URL.Query().Get("hash") {
		return nil, problem{409, "Another backup was tested meanwhile. Test this one again."}
	}
	tx, err := a.db.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	losses, err := lossesSince(ctx, tx, tested.Chains)
	if err != nil {
		return nil, err
	}
	return losses, tx.Commit(ctx)
}

// testedArchive asks the backup worker which archive passed its last test.
func testedArchive(ctx context.Context) (*backupReceipt, error) {
	unreachable := problem{503, "The backup service is unreachable."}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "http://backup/?files=none", nil)
	if err != nil {
		return nil, err
	}
	res, err := backupTransport.RoundTrip(req)
	if err != nil {
		return nil, unreachable
	}
	defer res.Body.Close()
	var status struct {
		Receipt *backupReceipt `json:"receipt"`
	}
	if res.StatusCode != http.StatusOK || json.NewDecoder(io.LimitReader(res.Body, backupStatusLimit)).Decode(&status) != nil {
		return nil, unreachable
	}
	return status.Receipt, nil
}

// lossesSince reads them from the lines of the log behind these ends of its chains.
func lossesSince(ctx context.Context, tx pgx.Tx, chains []chainEnd) (*restoreLosses, error) {
	entered, known, err := enteredSince(ctx, tx.Conn(), &savedBooks{Chains: chains}, false)
	losses := &restoreLosses{Known: known, Entered: entered != nil, Entries: []lostEntry{}, Receipts: []waitingReceipt{}}
	if err != nil || entered == nil {
		return losses, err
	}
	rows, err := tx.Query(ctx, lostEntries, chains, lostKinds)
	if err != nil {
		return nil, err
	}
	if losses.Entries, err = pgx.CollectRows(rows, pgx.RowToStructByPos[lostEntry]); err != nil {
		return nil, err
	}
	rows, err = tx.Query(ctx, `SELECT w.id::text,w.name,w.note,`+accountLabel+`,false,coalesce(w.taken_at,w.created_at) AS taken,NULL::bytea,
			coalesce(to_char(w.printed_at,'YYYY-MM-DD"T"HH24:MI'),''),coalesce(w.amount,0)
		FROM waiting_receipts w JOIN users u ON u.name=w.taken_by
		WHERE EXISTS(SELECT FROM audit a JOIN audit_seals s ON s.audit_id=a.id
			JOIN jsonb_to_recordset($1::jsonb) archive(lane text,position bigint) ON archive.lane=s.lane AND s.position>archive.position
			WHERE a.entity_type='waiting_receipts' AND a.subject=w.id::text AND a.action='CREATE')
		ORDER BY taken,w.id`, chains)
	if err != nil {
		return nil, err
	}
	losses.Receipts, err = pgx.CollectRows(rows, pgx.RowToStructByPos[waitingReceipt])
	return losses, err
}

// lostEntries selects the entries of the kinds $2 that differ from those behind
// the ends $1 of the log. An entry was in the archive where the first line since
// does not create it. One moved or entered again since goes on under another ID:
// it is not missing, it is only as it was again. So is a booking whose receipts
// came or changed since, or were given to another one: whose they were is told by
// the operation of the revision they had, also where they went with that other one.
// None goes without its booking (goesWith). Its number and place alone are no change.
// The log names an entry by its key, which is worked out once for each.
const lostEntries = `WITH RECURSIVE since AS MATERIALIZED (
		SELECT a.event,a.subject,(array_agg(a.action ORDER BY s.position))[1]='CREATE' AS made,
			bool_or(a.action='DELETE' OR a.action='UPDATE' AND a.changes-'{revision,device,cash_order,balance_order}'::text[]<>'{}') AS edited,
			min((a.changes#>>'{revision,old_value}')::bigint) AS revision
		FROM jsonb_to_recordset($1::jsonb) archive(lane text,position bigint)
			JOIN audit_seals s ON s.lane=archive.lane AND s.position>archive.position JOIN audit a ON a.id=s.audit_id
		WHERE a.entity_type='entries' GROUP BY a.event,a.subject),
	keyed AS MATERIALIZED (
		SELECT event,id,kind,attachment_metadata->>'Reference' AS entry,audit_object_key('object',to_jsonb(id)) AS subject
		FROM entries WHERE kind=ANY($2) OR kind='attachment'),
	removed AS MATERIALIZED (
		SELECT r.event,r.target,audit_object_key('object',to_jsonb(r.target)) AS subject,r.cash_order,o.kind,o.data,n.event AS to_event,n.target AS to_id
		FROM entry_removals r JOIN operations o ON o.id=r.operation LEFT JOIN operations n ON n.id=coalesce(r.returned,r.destination_operation)
		WHERE o.kind=ANY($2) OR o.kind='attachment'),
	gone AS MATERIALIZED (
		SELECT r.* FROM removed r JOIN since s USING(event,subject) WHERE NOT s.made AND r.kind<>'attachment'),
	became(event,target,at_event,at_id) AS (
		SELECT event,target,event,target FROM gone
		UNION ALL SELECT b.event,b.target,r.to_event,r.to_id
			FROM became b JOIN removed r ON r.event=b.at_event AND r.target=b.at_id WHERE r.to_id IS NOT NULL),
	had AS MATERIALIZED (
		SELECT o.event,o.data->>'Reference' AS entry,count(*)::int AS number
		FROM since s JOIN (SELECT event,subject,id FROM keyed WHERE kind='attachment'
				UNION ALL SELECT event,subject,target FROM removed WHERE kind='attachment') k USING(event,subject)
			JOIN operations o ON o.event=k.event AND o.target=k.id AND o.base=s.revision-1
		WHERE s.edited AND NOT s.made AND o.outcome='Übernommen' GROUP BY 1,2),
	receipts AS MATERIALIZED (
		SELECT event,entry,count(id)::int AS number,bool_or(touched) AS touched
		FROM (SELECT k.event,k.entry,k.id,s.made OR s.edited AS touched
				FROM keyed k LEFT JOIN since s USING(event,subject) WHERE k.kind='attachment'
			UNION ALL SELECT event,entry,NULL,true FROM had) r
		GROUP BY event,entry),
	listed AS (
		SELECT CASE WHEN s.made AND b.at_id IS NULL THEN 'missing' ELSE 'changed' END AS state,
			e.event,e.id,e.kind,e.data,e.cash_order,coalesce(r.number,0) AS receipts
		FROM keyed k LEFT JOIN since s USING(event,subject) LEFT JOIN receipts r ON r.event=k.event AND r.entry=k.id
			LEFT JOIN became b ON b.at_event=k.event AND b.at_id=k.id JOIN entries e ON e.event=k.event AND e.id=k.id
		WHERE k.kind<>'attachment' AND (s.made OR s.edited OR r.touched)
		UNION ALL
		SELECT 'back',g.event,g.target,g.kind,g.data,g.cash_order,coalesce(h.number,0)
		FROM gone g LEFT JOIN had h ON h.event=g.event AND h.entry=g.target WHERE NOT EXISTS(SELECT FROM became b JOIN entries e ON e.event=b.at_event AND e.id=b.at_id WHERE b.event=g.event AND b.target=g.target))
	SELECT l.state,l.id,l.kind,v.name,v.general_ledger,l.data,
		coalesce((SELECT jsonb_object_agg(field,x.data->>'Label') FROM unnest('{Account,To,Wallet,Bar}'::text[]) field
			JOIN entries x ON x.event=l.event AND x.id=l.data->>field WHERE x.data->>'Label'<>''),'{}') ||
			jsonb_strip_nulls(jsonb_build_object('Contact',(SELECT c.data->>'Label' FROM directory c WHERE c.id=coalesce(nullif(l.data->>'Contact',''),
				(SELECT x.data->>'Contact' FROM entries x WHERE x.event=l.event AND x.id IN (l.data->>'Reference',l.data->'Fields'->>'bill') AND x.data->>'Contact'<>'' LIMIT 1))))),
		l.receipts
	FROM listed l JOIN event_records v ON v.id=l.event
	ORDER BY l.data->>'Date',l.cash_order,l.id`
