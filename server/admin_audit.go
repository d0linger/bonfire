package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"

	"github.com/jackc/pgx/v5"
)

var processStarted = time.Now()

var serverBuild = sync.OnceValue(func() string {
	path, err := os.Executable()
	if err != nil {
		return "Unknown"
	}
	file, err := os.Open(path) // #nosec G304 -- path came from os.Executable and is used only to hash the running binary.
	if err != nil {
		return "Unknown"
	}
	defer file.Close()
	h := sha256.New()
	if _, err = io.Copy(h, file); err != nil {
		return "Unknown"
	}
	return fmt.Sprintf("%x", h.Sum(nil)[:8])
})

// Log the established account, never the credentials or a freely supplied identity.
func logDeniedLogin(ctx context.Context, db factorExecutor, r *http.Request) error {
	name, _, basic := r.BasicAuth()
	if basic {
		_, err := db.Exec(ctx, `INSERT INTO audit(username,action,subject)
			SELECT name,'Anmeldung abgewiesen','Passwort oder zweiter Faktor' FROM users WHERE coalesce(login_alias,name)=$1`, loginName(name))
		return err
	}
	if token, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bonfire-Challenge "); ok {
		_, err := db.Exec(ctx, `INSERT INTO audit(username,action,subject)
			SELECT username,'Anmeldung abgewiesen','Zweiter Faktor' FROM login_challenges WHERE token=$1`, hash(token))
		return err
	}
	return nil
}

// getOnly answers HEAD on a GET route whose GET changes state or leaves a
// record, which a request for the headers alone must not do.
func getOnly(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Allow", http.MethodGet)
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusMethodNotAllowed)
}

func (a *app) registerAdminAudit(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/admin/audit", route(a.adminAudit))
	mux.HandleFunc("GET /api/admin/audit/decision", route(a.adminDecision))
	// ServeMux also matches HEAD on a GET route. Only an actual detail read
	// should create a decision-disclosure event, and only an actual check
	// recomputes the chains and replaces the last verification.
	mux.HandleFunc("HEAD /api/admin/audit/decision", getOnly)
	mux.HandleFunc("POST /api/admin/audit/export", route(a.adminAudit))
	mux.HandleFunc("GET /api/admin/audit/integrity", route(a.adminIntegrity))
	mux.HandleFunc("HEAD /api/admin/audit/integrity", getOnly)
	mux.HandleFunc("GET /api/admin/status", route(a.adminStatus))
}

func (a *app) auditAccess(ctx context.Context, r *http.Request, allowReview bool) (string, string, error) {
	cookie, err := r.Cookie("bonfire_session")
	if err != nil || cookie.Value == "" || r.Header.Get("Authorization") != "" {
		return "", "", problem{401, "Sign in with your personal account."}
	}
	user, role, err := a.auth(ctx, r)
	if err == nil && role != roleAdmin && !(allowReview && (role == roleRead || role == roleWrite)) {
		return "", "", problem{403, "You do not have access to this area."}
	}
	return user, role, err
}

// setAuditActor binds a verified account to this transaction only. Pooled
// connections cannot carry the identity into the next request.
func setAuditActor(ctx context.Context, tx pgx.Tx, actor string) error {
	_, err := tx.Exec(ctx, "SELECT set_config('bonfire.actor',$1,true)", actor)
	return err
}

const auditWithheld = "Sensitive detail withheld."

type auditEntry struct {
	ID                                                        int64
	At                                                        time.Time
	User, Action, Subject, Event, Year, Source, Kind, Outcome string
	Base, Revision                                            *int64
	PreviousCents, Cents                                      *int64
	LocalTime                                                 *time.Time
	Origin, Destination, Reason                               string
	EntityType                                                string
	Changes                                                   json.RawMessage
	HasDecision                                               bool
}

const auditJoins = ` FROM audit a
 LEFT JOIN event_records e ON e.id=a.event
 LEFT JOIN fiscal_years y ON y.id=coalesce(e.fiscal_year, CASE a.entity_type
   WHEN 'fiscal_years' THEN audit_operation_id(a.subject)
   WHEN 'fire_year_counts' THEN audit_operation_id(split_part(a.subject,':',1)) END)
 LEFT JOIN operations o ON (a.action IN ('Übernommen','Konflikt','Archiviert','Wiederhergestellt')
 OR a.action LIKE ANY(ARRAY['beibehalten: %','übernehmen: %','Storno und Ersatz · %','Kontozuordnung geklärt · %','Eintrag entfernt · %','Buchung storniert · %','Eintrag umgebucht · %','Umbuchung aus Veranstaltung · %'])) AND o.event=a.event AND o.id=CASE WHEN a.subject ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN a.subject::uuid END
 LEFT JOIN devices d ON d.id=coalesce(a.actor_device,o.device)
 ` + auditPrintJoins

// accountLabel names an account (alias u) the way the audit views show it:
// the display name with the sign-in name, or the sign-in name alone. The
// sign-in name keeps two accounts with the same display name apart.
const accountLabel = `CASE WHEN btrim(u.display_name) IN ('',coalesce(u.login_alias,u.name)) THEN coalesce(u.login_alias,u.name)
 ELSE btrim(u.display_name)||' ('||coalesce(u.login_alias,u.name)||')' END`

// auditAccounts maps the pseudonymous actor IDs the audit stores to the
// accounts behind them. Rows keep their IDs; the views show the account. An
// ID without an account, or of a service, stays as stored.
const auditAccounts = `SELECT audit_actor_id(u.name) AS id,` + accountLabel + ` AS label,
 coalesce(u.login_alias,u.name) AS login,nullif(btrim(u.display_name),'') AS display FROM users u`

// auditActorLabel is the shown actor of audit row a, for queries that do not
// join auditAccounts.
const auditActorLabel = `coalesce((SELECT ` + accountLabel + ` FROM users u
 WHERE audit_actor_id(u.name)=audit_stored_actor_id(a.username)),audit_stored_actor_id(a.username))`

// journalActorLabel shows the author of journal row j as the audit views do,
// so a renamed account's earlier sign-in name stays internal. An author
// without an account keeps the stored name.
const journalActorLabel = `coalesce((SELECT ` + accountLabel + ` FROM users u WHERE u.name=j.actor),j.actor)`

// auditGrant tells the audit rows (alias a) about who may open a workspace,
// from this release and earlier ones. They name accounts, so only
// administrators see them, although they belong to the workspace.
const auditGrant = `(coalesce(a.entity_type,'')='grants_event' OR a.action ~ '^(grant|revoke|Zugriff zugewiesen|Zugriff entzogen|Benutzer zugewiesen)( |$)')`

// auditOpenReason tells the parts of a recorded reason (f.seg) that the server
// wrote itself; any other part is somebody's text and is withheld. The server
// adds such parts only to the rows about accounts, which administrators see.
const auditOpenReason = `($1='Admin' AND (f.seg IN ('Wechsel bei nächster Anmeldung','Passkeys entfernt','Zugänge widerrufen','Anmeldename geändert')
 OR f.seg ~ '^Rolle (Admin|Write|Read)( → (Admin|Write|Read))?$' OR f.seg ~ '^Zugriff bis (unbefristet|[0-9]{4}-[0-9]{2}-[0-9]{2})$'))`

// Older audit entries may contain a free-text reason after the action.
// Keep reasons separate and expose financial data through specific allowlisted fields.
const auditProjection = `WITH accounts AS MATERIALIZED (` + auditAccounts + `), projected AS (
 SELECT a.id,a.at,coalesce(actor.label,audit_stored_actor_id(a.username)) AS "user",coalesce(a.entity_type,'') AS entity_type,a.changes,
 CASE WHEN a.action LIKE 'Storno und Ersatz · %' THEN 'Geldbewegung berichtigt'
      WHEN a.action LIKE 'Backup · %' OR a.action LIKE 'Spendenprüflauf · %' THEN left(a.action,180)
      WHEN a.action IN ('Übernommen','Konflikt') AND o.kind IS NOT NULL THEN
        CASE WHEN o.kind='original' THEN 'Belegausgabe'
             WHEN o.kind IN ('income','expense','payment','transfer','supply','skim','return','donation','card','fee','payout','refund','deposit','deposit-return','reimbursement','presale') THEN 'Geldbewegung'
             ELSE 'Facheintrag' END || ' · ' || a.action
      WHEN a.action LIKE 'grant %' THEN 'Zugriff zugewiesen'
      WHEN a.action LIKE 'revoke %' THEN 'Zugriff entzogen'
      WHEN a.action LIKE 'reopen %' THEN 'Arbeitsbereich wieder geöffnet'
      WHEN a.action LIKE 'reprint %' THEN 'Nachdruck'
      WHEN management.prefix IS NOT NULL THEN management.prefix
      ELSE left(split_part(split_part(a.action,' · ',1),': ',1),160) END AS action,
 CASE WHEN a.action IN ('Anmeldung erfolgreich','Abmeldung') AND a.subject='Sitzung' THEN 'Session'
      WHEN a.action='Anmeldung abgewiesen' AND a.subject='Passwort oder zweiter Faktor' THEN 'Password or second factor'
      WHEN a.action='Anmeldung abgewiesen' AND a.subject='Zweiter Faktor' THEN 'Second factor'
      WHEN a.action IN ('Passkey eingerichtet','Passkey entfernt') AND a.subject='Konto' THEN 'Account'
      WHEN a.entity_type IS NULL AND a.action IN ('Geschäftsjahr bearbeitet','Veranstaltung bearbeitet')
        AND a.subject !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN 'Sensitive detail withheld.'
      WHEN a.action='Nachdruck' THEN ` + auditPrintSubject + `
      WHEN o.target IS NOT NULL THEN audit_object_key('object',to_jsonb(o.target))
      -- Changes to accounts and grants name the account by its ID.
      WHEN a.entity_type IN ('users','grants_event')
        THEN coalesce((SELECT label FROM accounts WHERE id=a.subject),left(a.subject,256))
      -- Rows sealed before migration 038 may still name a raw login.
      WHEN audit_subject_is_account(a.action,a.subject,a.username,a.entity_type,a.event)
        THEN coalesce((SELECT label FROM accounts WHERE id=audit_actor_id(a.subject)),audit_actor_id(a.subject))
      ELSE left(a.subject,256) END AS subject, coalesce(e.name,'') AS event, coalesce(y.name,'') AS year,
 CASE WHEN d.online_actor THEN 'Online workspace' WHEN d.id IS NOT NULL THEN 'Device '||d.id::text
      WHEN a.username='service/system' OR audit_stored_actor_id(a.username)='legacy/System' THEN 'System' ELSE 'Server' END AS source,
 coalesce(o.kind,'') AS kind,
 CASE WHEN a.action IN ('Übernommen','Konflikt') THEN a.action
      WHEN a.action LIKE 'Backup · % failed' THEN 'Fehlgeschlagen'
      WHEN a.action LIKE 'Backup · % warning' THEN 'Mit Hinweis'
      WHEN a.action LIKE 'Backup · % ok' THEN 'Erfolgreich'
      WHEN a.action='Anmeldung abgewiesen' THEN 'Abgewiesen'
      ELSE coalesce(o.outcome,'') END AS outcome, o.base,
 o.local_time, a.event AS event_id,e.fiscal_year AS year_id,o.id AS op_id,
 CASE WHEN management.prefix IS NOT NULL THEN substr(a.action,length(management.prefix)+2)
      WHEN a.action LIKE ANY(ARRAY['Eintrag entfernt · %','Buchung storniert · %','Eintrag umgebucht · %','Umbuchung aus Veranstaltung · %'])
      THEN substr(a.action,strpos(a.action,' · ')+3)
      WHEN a.action LIKE 'Storno und Ersatz · %' THEN substr(a.action,length('Storno und Ersatz · ')+1)
      WHEN a.action LIKE 'beibehalten: %' OR a.action LIKE 'übernehmen: %' OR a.action LIKE 'Periode wieder geöffnet: %' THEN substr(a.action,strpos(a.action,': ')+2)
      WHEN a.event IS NULL AND a.action NOT LIKE 'Backup · %' AND strpos(a.action,' · ')>0 THEN substr(a.action,strpos(a.action,' · ')+3)
      WHEN a.action LIKE 'grant %' OR a.action LIKE 'revoke %' OR a.action LIKE 'reopen %' OR a.action LIKE 'reprint %' THEN substr(a.action,strpos(a.action,' ')+1)
      ELSE '' END AS reason
 ` + auditJoins + `
 LEFT JOIN LATERAL (
   SELECT prefix FROM unnest(ARRAY['Arbeitsbereich wieder geöffnet','Geschäftsjahr wieder geöffnet',
     'Kontozuordnung aktiviert','Kontozuordnung deaktiviert']) AS actions(prefix)
   WHERE starts_with(a.action,prefix || ' ')
 ) management ON true
 LEFT JOIN accounts actor ON actor.id=audit_stored_actor_id(a.username)
 -- Write keeps the books of every workspace: it sees their rows and those of
 -- fiscal years, fire brigade accounts and the wallet list, but not sign-ins,
 -- accounts or backups of the installation.
 WHERE ($1='Admin' OR ($1='Write' AND (a.event IS NOT NULL OR y.id IS NOT NULL
   OR a.entity_type IN ('fire_accounts','fire_account_links','wallet_catalog')
   OR (a.entity_type IS NULL AND a.action IN ('Feuerwehrkonto gepflegt','Wallet created','Wallet updated','Wallet retired'))))
   OR EXISTS (SELECT 1 FROM grants_event g WHERE g.event=a.event AND g.username=$2))
 AND ($1='Admin' OR NOT ` + auditGrant + `)
 AND ($3='' OR y.id=nullif($3,'')::uuid) AND ($4='' OR a.event=nullif($4,'')::uuid)
 AND ($5='' OR audit_stored_actor_id(a.username)=audit_actor_id($5) OR lower($5) IN (lower(actor.login),lower(actor.display),lower(actor.label)))
 AND ($6='' OR a.at >= (nullif($6,'')::date::timestamp AT TIME ZONE 'Europe/Vienna'))
 AND ($7='' OR a.at < ((nullif($7,'')::date+1)::timestamp AT TIME ZONE 'Europe/Vienna'))
 AND ($8::bigint=0 OR a.id<$8)
), localized AS (
 SELECT projected.*,coalesce($13::jsonb->>action,action) AS action_label,
    coalesce($13::jsonb->>outcome,outcome) AS outcome_label FROM projected
), page AS (
 SELECT * FROM localized WHERE ($9='' OR ('#' || id::text)=$9 OR strpos(lower(concat_ws(' ',action,action_label,subject,entity_type,event,year,"user",kind,outcome,outcome_label,id::text)),lower($9))>0)
 AND ($10='' OR strpos(lower(action),lower($10))>0 OR strpos(lower(action_label),lower($10))>0)
 AND ($11='' OR outcome=$11 OR outcome_label=$11)
 ORDER BY id DESC LIMIT $12)
 SELECT p.id,p.at,p."user",p.action_label,p.subject,p.event,p.year,p.source,p.kind,p.outcome_label,p.base,
 after.revision, (prior.data->>'Amount')::bigint AS previous_cents,(after.data->>'Amount')::bigint AS cents,p.local_time,
 coalesce(audit_object_key('object', nullif(after.data->'Account','""'::jsonb)),'') AS origin,
 coalesce(audit_object_key('object', nullif(after.data->'To','""'::jsonb)),'') AS destination, CASE WHEN p.reason = '' THEN '' ELSE concat_ws(' · ',
   (SELECT string_agg(f.seg,' · ' ORDER BY f.n) FROM unnest(string_to_array(p.reason,' · ')) WITH ORDINALITY AS f(seg,n)
     WHERE ` + auditOpenReason + `),
   CASE WHEN EXISTS (SELECT FROM unnest(string_to_array(p.reason,' · ')) AS f(seg)
     WHERE NOT ` + auditOpenReason + `)
     THEN 'Sensitive detail withheld.' END) END AS reason, p.entity_type,p.changes,
 ($1='Admin' AND EXISTS (SELECT FROM decision_evidence WHERE audit_id=p.id)) AS has_decision
 FROM page p LEFT JOIN LATERAL (SELECT revision,data FROM journal_history WHERE event=p.event_id AND operation=p.op_id AND direction=1 ORDER BY id DESC LIMIT 1) after ON true
 LEFT JOIN LATERAL (SELECT data FROM journal_history WHERE event=p.event_id AND operation=p.op_id AND direction=-1 ORDER BY id DESC LIMIT 1) prior ON true
 ORDER BY p.id DESC`

var sensitiveReason = regexp.MustCompile(`(?i)(passwor[dt]|kennwort|secret|token|otp|recovery|wiederherstellungscode|geburt|date of birth|birthdate|iban|[a-z]{2}[0-9]{2}[ ]?[0-9]{4}|[\w.+-]+@[\w.-]+\.[a-z]{2,})`)

func (a *app) adminAudit(ctx context.Context, w http.ResponseWriter, r *http.Request) (any, error) {
	user, role, err := a.auditAccess(ctx, r, true)
	if err != nil {
		return nil, err
	}
	q := r.URL.Query()
	export := r.Method == http.MethodPost
	limit := 50
	if export {
		limit = 10000
	}
	before := int64(0)
	if !export && q.Get("before") != "" {
		before, err = strconv.ParseInt(q.Get("before"), 10, 64)
		if err != nil || before < 1 {
			return nil, fail("Invalid page boundary.")
		}
	}
	for _, name := range []string{"year", "event"} {
		if val := q.Get(name); val != "" && !idPattern.MatchString(val) {
			return nil, fail("Invalid workspace or fiscal year.")
		}
	}
	for _, name := range []string{"from", "until"} {
		if v := q.Get(name); v != "" && !date(v) {
			return nil, fail("Invalid date.")
		}
	}
	if q.Get("until") != "" && q.Get("from") > q.Get("until") {
		return nil, fail("Check the date range.")
	}
	for _, k := range []string{"q", "action", "outcome"} {
		if len(q.Get(k)) > 256 {
			return nil, fail("The search text is too long.")
		}
	}
	// The user filter takes a shown account: a display name of up to 160
	// bytes with a sign-in name of up to 254 in brackets.
	if len(q.Get("user")) > 512 {
		return nil, fail("The search text is too long.")
	}
	tx, err := a.db.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	rows, err := tx.Query(ctx, auditProjection, role, user, q.Get("year"), q.Get("event"), q.Get("user"),
		q.Get("from"), q.Get("until"), before, strings.TrimSpace(q.Get("q")), q.Get("action"), q.Get("outcome"), limit+1, auditLabels)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	// Field diffs for split payments can be considerably larger than a simple
	// entry. Bound how much JSON an export retains before the CSV is encoded.
	items := make([]auditEntry, 0, 50)
	changeBytes := 0
	for rows.Next() {
		item, err := pgx.RowToStructByPos[auditEntry](rows)
		if err != nil {
			return nil, err
		}
		changeBytes += len(item.Changes)
		if export && changeBytes > 8<<20 {
			return nil, fail("The selected changes are too large to export. Narrow the date range or filters.")
		}
		items = append(items, item)
	}
	if err = rows.Err(); err != nil {
		return nil, err
	}
	more := len(items) > limit
	if export {
		if more {
			return nil, fail("Exports are limited to 10,000 entries. Narrow the date range or filters.")
		}
		out, err := auditCSV(items)
		if err != nil {
			return nil, err
		}
		_, err = tx.Exec(ctx, "INSERT INTO audit(username,action,subject) VALUES($1,'Audit-CSV exportiert',$2)", user, fmt.Sprintf("%d entries", len(items)))
		if err != nil {
			return nil, err
		}
		return map[string]string{"csv": out}, tx.Commit(ctx)
	}
	if more {
		items = items[:limit]
	}
	return map[string]any{"rows": items, "more": more}, tx.Commit(ctx)
}

func csvText(s string) string {
	// Leading whitespace of any kind, as the journal export treats it.
	t := strings.TrimLeftFunc(s, unicode.IsSpace)
	if t != "" && strings.ContainsAny(t[:1], "=+-@") || strings.HasPrefix(s, "\t") || strings.HasPrefix(s, "\r") || strings.HasPrefix(s, "\n") {
		return "'" + s
	}
	return s
}

func auditCSV(items []auditEntry) (string, error) {
	var b bytes.Buffer
	b.WriteString("\uFEFF")
	w := csv.NewWriter(&b)
	w.Comma = ';'
	w.UseCRLF = true
	err := w.Write([]string{"Event", "Server time (UTC)", "User", "Action", "Fiscal year", "Workspace", "Object", "Source", "Type", "Outcome", "Previous revision", "New revision", "Before (cents)", "After (cents)", "Source account", "Destination account", "Reason", "Local time (UTC)", "Entity type", "Field changes (JSON)"})
	num := func(n *int64) string {
		if n == nil {
			return ""
		}
		return strconv.FormatInt(*n, 10)
	}
	for _, e := range items {
		local := ""
		if e.LocalTime != nil {
			local = e.LocalTime.UTC().Format(time.RFC3339)
		}
		record := []string{strconv.FormatInt(e.ID, 10), e.At.UTC().Format(time.RFC3339), e.User, e.Action, e.Year, e.Event, e.Subject, e.Source, e.Kind, e.Outcome, num(e.Base), num(e.Revision), num(e.PreviousCents), num(e.Cents), e.Origin, e.Destination, e.Reason, local, e.EntityType, string(e.Changes)}
		for i := range record {
			record[i] = csvText(record[i])
		}
		if err == nil {
			err = w.Write(record)
		}
	}
	w.Flush()
	if err == nil {
		err = w.Error()
	}
	return b.String(), err
}

type auditChainCheck struct {
	Lane    string
	Entries int64
	OK      bool
}

type auditVerification struct {
	Chains []auditChainCheck
	At     time.Time
}

func (a *app) chainChecks(ctx context.Context) ([]auditChainCheck, error) {
	// Check adjacency, the recorded head, recomputed content hashes and any unsealed rows in one snapshot.
	rows, err := a.db.Query(ctx, `WITH links AS(
	  SELECT s.*,lag(s.digest,1,''::bytea) OVER(PARTITION BY s.lane ORDER BY s.position) AS previous,
	    row_number() OVER(PARTITION BY s.lane ORDER BY s.position) AS expected FROM audit_seals s)
	  SELECT CASE h.lane WHEN 'Betrieb' THEN 'Operations' WHEN 'Finanzen' THEN 'Finance' ELSE h.lane END,h.position,
	    h.position=count(l.audit_id) AND coalesce(bool_and(l.position=l.expected AND
	     l.digest=audit_row_hash(l.previous,l.lane,l.position,a,l.history_limit,l.has_operation) AND
	     l.lane=CASE WHEN a.event IS NULL THEN 'Betrieb' ELSE 'Finanzen' END),true)
	    AND h.digest=coalesce((SELECT s.digest FROM audit_seals s WHERE s.lane=h.lane ORDER BY s.position DESC LIMIT 1),''::bytea)
	    AND NOT EXISTS(SELECT FROM audit u LEFT JOIN audit_seals s ON s.audit_id=u.id WHERE s.audit_id IS NULL
	      AND h.lane=CASE WHEN u.event IS NULL THEN 'Betrieb' ELSE 'Finanzen' END)
	  FROM audit_chain_heads h LEFT JOIN links l ON l.lane=h.lane LEFT JOIN audit a ON a.id=l.audit_id
	  GROUP BY h.lane,h.position,h.digest ORDER BY h.lane`)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[auditChainCheck])
}

func (a *app) adminIntegrity(ctx context.Context, w http.ResponseWriter, r *http.Request) (any, error) {
	if _, _, err := a.auditAccess(ctx, r, false); err != nil {
		return nil, err
	}
	// Serialize the snapshot and its publication so status always sees the latest observation.
	a.integrityMu.Lock()
	defer a.integrityMu.Unlock()
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	started := time.Now().UTC()
	checks, err := a.chainChecks(ctx)
	if err != nil {
		return nil, err
	}
	result := &auditVerification{Chains: checks, At: started}
	a.lastIntegrity.Store(result)
	return map[string]any{"chains": result.Chains, "at": result.At}, nil
}

func (a *app) adminStatus(ctx context.Context, w http.ResponseWriter, r *http.Request) (any, error) {
	if _, _, err := a.auditAccess(ctx, r, false); err != nil {
		return nil, err
	}
	var version string
	var schema int
	var size, sessions, conflicts int64
	err := a.db.QueryRow(ctx, `SELECT current_setting('server_version'),pg_database_size(current_database()),
	  (SELECT max(version) FROM migrations),(SELECT count(*) FROM sessions WHERE expires>now()),
	  (SELECT count(*) FROM operations WHERE outcome='Konflikt')`).Scan(&version, &size, &schema, &sessions, &conflicts)
	if err != nil {
		return nil, err
	}
	chains := []auditChainCheck{}
	var verifiedAt *time.Time
	if last := a.lastIntegrity.Load(); last != nil {
		chains, verifiedAt = last.Chains, &last.At
	}
	stat := a.db.Stat()
	return map[string]any{"at": time.Now().UTC(), "started": processStarted.UTC(), "runtime": runtime.Version(),
		"build": serverBuild(), "release": release(), "postgres": version, "databaseBytes": size, "schema": schema, "sessions": sessions, "conflicts": conflicts,
		"openConnections": stat.TotalConns(), "usedConnections": stat.AcquiredConns(), "maxConnections": stat.MaxConns(),
		"offline": offlineEnabled(), "chains": chains, "chainsVerifiedAt": verifiedAt, "appDisk": appDiskCapacity(), "failedRequests": failedRequests.Load()}, nil
}
