-- A donor assigned to a donation of a closed workspace (December 2026).
--
-- The assignment is an entry of the kind "donor-link" in an open general
-- cashbook; the donation it names stays as it was closed. The audit log names
-- that kind like the others instead of masking it.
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
    IF field='kind' AND t=ANY(string_to_array('bill income expense refund deposit deposit-return transfer outlay reimbursement card fee payout cashback donation sponsorship payment presale price contact bar wallet shift count plan supply skim return opening actual period template attachment attachment-file original dispatch organization handover import-source account paper reserve source-question donor-link',' ')) THEN RETURN v; END IF;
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

-- Each completed merge from now on: the duplicate and the contact kept,
-- written by the server in the merge's own transaction. A file for the tax
-- office follows these alone to tell whether an approved donation's donor is
-- still the same person. Merges from before are not listed, as nothing proves
-- which contact they kept: an approved donation whose donor such a merge
-- replaced asks for a correction run instead of a file.
CREATE TABLE contact_merge_links (
    duplicate text PRIMARY KEY,
    kept text NOT NULL,
    merged_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON contact_merge_links
 FOR EACH ROW EXECUTE FUNCTION capture_audit_change('duplicate');

-- Which contact one was merged into is shown on the archived duplicate. A
-- link there is kept only while it is still the one a completed merge wrote:
-- the contact has a recorded merge and no contact save reached it after its
-- last one, such as a restore that could have replaced the link before the
-- server kept the field. Any other is removed.
DO $$
BEGIN
    PERFORM set_config('bonfire.actor','service/operator',true);
    UPDATE directory d SET revision=revision+1,data=jsonb_set(data,'{Fields}',(data->'Fields')-'mergedInto')
    WHERE d.data->'Fields' ? 'mergedInto'
      AND NOT EXISTS(SELECT FROM (SELECT max(a.at) AS merged FROM audit a WHERE a.action='Kontakt zusammengeführt' AND a.subject=d.id) m
          WHERE m.merged IS NOT NULL
            AND NOT EXISTS(SELECT FROM operations o WHERE o.kind='contact' AND o.target=d.id AND o.recorded_at>=m.merged));
END
$$;
