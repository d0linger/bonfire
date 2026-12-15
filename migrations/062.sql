-- Round-two additions (December 2026).
--
-- A Read account can end on a date, for example the auditors' access for
-- their check of a year. The app disables it the day after and ends its
-- sessions; the audit log records both.
ALTER TABLE users ADD COLUMN access_until date;

-- The general cashbook's plan for a fiscal year: planned income and expenses
-- per category, in cents, as {"Income":{...},"Expenses":{...}}. Each save
-- raises the revision, so two people cannot overwrite each other unseen.
ALTER TABLE fiscal_years
    ADD COLUMN budget jsonb NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN budget_revision integer NOT NULL DEFAULT 0;

-- An incoming invoice to pay is an entry of the kind "bill"; the audit log
-- names that kind like the others instead of masking it.
CREATE OR REPLACE FUNCTION audit_safe_value(field text,v jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE
    t text;
BEGIN
    IF v IS NULL OR v='null' THEN RETURN NULL; END IF;
    IF field IN ('pieces','data.Pieces') AND jsonb_typeof(v)='object' THEN
        IF NOT EXISTS (SELECT FROM jsonb_each(v) e WHERE
            e.key NOT IN ('1','2','5','10','20','50','100','200','500','1000','2000','5000','10000','20000')
            OR jsonb_typeof(e.value)<>'number' OR e.value::text !~ '^[0-9]{1,12}$') THEN RETURN v; END IF;
    END IF;
    -- Do not stringify document blobs, nested objects or unconstrained text.
    IF jsonb_typeof(v) IN ('array','object') OR pg_column_size(v)>256 THEN RETURN '"***REDACTED***"'; END IF;
    t := v #>> '{}';
    IF field IN ('QuantityMilli','UnitCents','AllocationCents') AND jsonb_typeof(v)='number' AND t ~ '^[0-9]{1,12}$' THEN
        IF (field='QuantityMilli' AND t::bigint BETWEEN 1 AND 10000000) OR
            (field='UnitCents' AND t::bigint<=999999999) OR
            (field='AllocationCents' AND t::bigint BETWEEN 1 AND 999999999999) THEN RETURN v; END IF;
    END IF;
    IF field IN ('amount','actual','opening','float_cents','revision','version','base','seq','cash_order',
        'balance_order','source_revision','opening_source_revision','number','previous_number','direction',
        'account_revision','online_number_floor','digital_count','block','data.Amount','data.Number')
        AND jsonb_typeof(v)='number' AND t ~ '^-?[0-9]{1,19}$' THEN RETURN v; END IF;
    IF field IN ('active','closed','accounts','general_ledger','account_mode','sealed','online_actor',
        'donor_access','password_change_required','data.Retired') AND jsonb_typeof(v)='boolean' THEN RETURN v; END IF;
    IF field IN ('starts','ends','counted_on','data.Date','data.To','data.Fields.due') AND
        t ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN RETURN v; END IF;
    IF field IN ('at','recorded_at','local_time','created_at','reopened_at','deleted_at','started_at',
        'expires','completed_at','received_at','last_used_at','passkey_revision_at') AND
        t ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+(Z|[+-][0-9:]+)?$' THEN RETURN v; END IF;
    IF field IN ('id','event','source_event','fiscal_year','year','opening_source_year','device','actor',
        'account','wallet','request','report','request_id','previous','operation','destination_operation',
        'public_id','local_id','entry_id','subject','receipt','target','period_id','period',
        'data.Bar','data.Wallet','data.Account','data.Contact','data.To') AND jsonb_typeof(v) IN ('string','number') THEN
        IF t='' THEN RETURN v; END IF;
        RETURN to_jsonb(public.audit_object_key('object',v));
    END IF;
    IF field='role' AND t IN ('Admin','Write','Read') THEN RETURN v; END IF;
    IF field='kind' AND t=ANY(string_to_array('bill income expense refund deposit deposit-return transfer outlay reimbursement card fee payout cashback donation sponsorship payment presale price contact bar wallet shift count plan supply skim return opening actual period template attachment attachment-file original dispatch organization handover import-source account paper reserve source-question',' ')) THEN RETURN v; END IF;
    IF (field='data.Fields.countScope' AND t IN ('all','wallet')) OR
       (field='data.Fields.countMode' AND t IN ('amount','pieces')) OR
       (field='data.Phase' AND t IN ('Anfang','Ende','Zwischenstand')) OR
       (field='data.Fields.lifecycle' AND t IN ('Archiviert','Wiederhergestellt')) OR
       (field='status' AND t IN ('Geprüft','Exportiert','Übermittelt','Bestätigt','Korrektur')) OR
       (field='incident_state' AND t IN ('','missing','incomplete','returning')) OR
       (field='data.Method' AND t IN ('Bar','Bank','Überweisung','Karte','Cash','Card','Transfer')) OR
       (field='outcome' AND t IN ('Übernommen','Konflikt','Geklärt','Eintrag entfernt','Buchung storniert','Eintrag umgebucht')) THEN RETURN v; END IF;
    IF field IN ('data.Fields.saleQuantity','data.Fields.unitCents','data.Fields.suggestedFloatCents',
        'data.Fields.revision','data.PostingOrder','data.BalanceOrder') AND
        jsonb_typeof(v)='string' AND t ~ '^[0-9]{1,19}$' THEN RETURN v; END IF;
    RETURN '"***REDACTED***"';
END
$$;

-- Donation data for the tax office. Each donor keeps one reference number per
-- year in every file sent (donor: the SHA-256 of the identifier, never the
-- identifier itself); each file built is kept with its MessageRefId, which is
-- used once, and the totals it leaves the tax office with.
CREATE TABLE donation_refs (
    period text NOT NULL,
    donor text NOT NULL,
    refnr text NOT NULL,
    PRIMARY KEY (period, donor),
    UNIQUE (period, refnr)
);
-- base: the totals the tax office held before the file; state: after it.
-- A protocol from FinanzOnline that rejects records sets those back to base.
CREATE TABLE donation_transmissions (
    message_ref text PRIMARY KEY,
    report uuid NOT NULL REFERENCES donation_reports,
    base jsonb NOT NULL,
    state jsonb NOT NULL,
    file bytea NOT NULL,
    actor text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    protocol bytea,
    protocol_at timestamptz
);
-- The transmission of a review run names the file uploaded to FinanzOnline;
-- none when the run went through the federation's sheet or another way.
ALTER TABLE donation_report_steps ADD COLUMN message_ref text REFERENCES donation_transmissions,
    ADD CONSTRAINT donation_step_file CHECK (message_ref IS NULL OR status='Übermittelt');
-- The automatic end of a Read account names the account, like the other
-- account actions, so the audit log shows its label (from 052).
CREATE OR REPLACE FUNCTION audit_subject_is_account(action text, subject text, username text, entity_type text, workspace uuid) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
    SELECT entity_type IS NULL AND action IS DISTINCT FROM 'Decision explanation viewed' AND (
        (subject=username AND NOT (subject=workspace::text AND (
            split_part(action,' · ',1)='Veranstaltung bearbeitet'
            OR starts_with(action,'Arbeitsbereich wieder geöffnet')
            OR starts_with(action,'reopen ')))) OR
        position('@' in subject)>0 OR
        starts_with(action,'grant ') OR starts_with(action,'revoke ') OR
        split_part(action,' · ',1) IN ('Benutzer angelegt','Benutzer zugewiesen','Kontodaten bearbeitet',
        'Benutzer gesperrt','Benutzer wieder aktiviert','Benutzer gelöscht','Sitzungen widerrufen','Passwort zurückgesetzt',
        'Zweiter Faktor und Recoverycodes zurückgesetzt','Startpasswort geändert','Zugriff zugewiesen','Zugriff entzogen',
        'Zugriffsende erreicht'))
$$;
-- A contact merge under way: the contact kept and the bookings the browser
-- saw, until the server ends the merge. It keeps that destination across a
-- reload, and the end of the merge knows which donations it moved. Each
-- booking says whether it was a reportable donation of the duplicate before
-- it moved ({"Event","ID","Reportable"}).
CREATE TABLE contact_merges (
    duplicate text PRIMARY KEY,
    kept text NOT NULL,
    bookings jsonb NOT NULL DEFAULT '[]',
    started_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON contact_merges
 FOR EACH ROW EXECUTE FUNCTION capture_audit_change('duplicate');
CREATE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON donation_refs
 FOR EACH ROW EXECUTE FUNCTION capture_audit_change('period','refnr');
CREATE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON donation_transmissions
 FOR EACH ROW EXECUTE FUNCTION capture_audit_change('message_ref');
