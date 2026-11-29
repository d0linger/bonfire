-- Existing rows retain their original hash format. The diff and its seal are
-- committed in the same transaction as the mutation that produced them.
ALTER TABLE audit ADD COLUMN entity_type text, ADD COLUMN changes jsonb, ADD COLUMN request_id uuid;
ALTER TABLE audit ADD CONSTRAINT audit_change_shape CHECK (
    (entity_type IS NULL AND changes IS NULL AND request_id IS NULL) OR
    (entity_type IS NOT NULL AND changes IS NOT NULL AND jsonb_typeof(changes)='object'
        AND action IN ('CREATE','UPDATE','DELETE'))
);
CREATE UNIQUE INDEX audit_request_once ON audit(request_id) WHERE request_id IS NOT NULL;
-- Recovery credentials have no non-secret individual ID in older databases.
ALTER TABLE recovery_codes ADD COLUMN audit_id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE;

ALTER FUNCTION audit_row_hash(bytea,text,bigint,audit,bigint,boolean) RENAME TO audit_legacy_row_hash;
CREATE FUNCTION audit_row_hash(previous bytea,lane text,pos bigint,item audit,journal_bound bigint,with_op boolean)
RETURNS bytea LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
    SELECT CASE WHEN item.entity_type IS NULL THEN
        public.audit_legacy_row_hash(previous,lane,pos,item,journal_bound,with_op)
    ELSE sha256(previous || convert_to(jsonb_build_array(
        'BONFIRE change v1',lane,pos,item.id,extract(epoch FROM item.at),item.event,item.username,
        item.action,item.subject,item.actor_device,journal_bound,with_op,item.entity_type,item.changes,item.request_id
    )::text,'UTF8')) END
$$;

-- A bulk edit can span both lanes. Acquire heads in a fixed order after the
-- business writes so a cashier never waits for a head while holding it in reverse.
CREATE OR REPLACE FUNCTION seal_new_audit_item() RETURNS trigger LANGUAGE plpgsql
SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
    PERFORM lane FROM public.audit_chain_heads ORDER BY lane FOR UPDATE;
    PERFORM public.seal_audit_item(NEW);
    RETURN NULL;
END
$$;
DROP TRIGGER audit_seal ON audit;
CREATE CONSTRAINT TRIGGER audit_seal AFTER INSERT ON audit DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION seal_new_audit_item();

-- Historic imported keys can contain arbitrary text. Only UUIDs and numeric
-- database keys pass through. Other keys get stable pseudonymous references.
CREATE FUNCTION audit_object_key(namespace text,value jsonb) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog AS $$
    SELECT CASE WHEN jsonb_typeof(value)='number' OR
        value #>> '{}' ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
        THEN value #>> '{}' ELSE 'ref-' || encode(sha256(convert_to(namespace||':'||value::text,'UTF8')),'hex') END
$$;

-- Only values from explicit typed domains leave this function in clear.
CREATE FUNCTION audit_safe_value(field text,v jsonb) RETURNS jsonb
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
    IF field='kind' AND t=ANY(string_to_array('income expense refund deposit deposit-return transfer outlay reimbursement card fee payout cashback donation sponsorship payment presale price contact bar wallet shift count plan supply skim return opening actual period template attachment attachment-file original dispatch organization handover import-source account paper reserve source-question',' ')) THEN RETURN v; END IF;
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

CREATE FUNCTION audit_delta(field text,a jsonb,b jsonb,policy text DEFAULT NULL) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
    SELECT CASE WHEN nullif(a,'null'::jsonb) IS NOT DISTINCT FROM nullif(b,'null'::jsonb) THEN '{}'::jsonb
        ELSE jsonb_build_object(field,jsonb_build_object('old_value',public.audit_safe_value(coalesce(policy,field),a),
            'new_value',public.audit_safe_value(coalesce(policy,field),b))) END
$$;

-- Match the application limits (200 invoice lines, 100 reimbursement splits).
-- Reject unexpected collection shapes as a single masked change; never emit
-- attacker-supplied keys as field names. Invoice line indexes are zero based.
CREATE FUNCTION audit_collection_delta(field text,a jsonb,b jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE
    original_a jsonb := a;
    original_b jsonb := b;
    result jsonb := '{}';
    k text;
    i integer;
    keys constant text[] := ARRAY['Description','QuantityMilli','UnitCents'];
BEGIN
    IF field='data.Lines' THEN
        a := coalesce(nullif(a,'null'),'[]'); b := coalesce(nullif(b,'null'),'[]');
        IF jsonb_typeof(a)='array' AND jsonb_typeof(b)='array' THEN
            IF greatest(jsonb_array_length(a),jsonb_array_length(b))<=200 AND NOT EXISTS(
                SELECT FROM jsonb_array_elements(a||b) AS elements(v) WHERE jsonb_typeof(v)<>'object'
            ) THEN
                FOR i IN 0..greatest(jsonb_array_length(a),jsonb_array_length(b))-1 LOOP
                    IF a->i IS NOT DISTINCT FROM b->i THEN CONTINUE; END IF;
                    FOREACH k IN ARRAY keys LOOP
                        result := result || public.audit_delta(format('%s[%s].%s',field,i,k),
                            a->i->k,b->i->k,k);
                    END LOOP;
                    result := result || public.audit_delta(format('%s[%s].Other',field,i),
                        nullif((a->i)-keys,'{}'),nullif((b->i)-keys,'{}'));
                END LOOP;
            END IF;
        END IF;
    ELSIF field='data.Allocations' THEN
        a := coalesce(nullif(a,'null'),'{}'); b := coalesce(nullif(b,'null'),'{}');
        IF jsonb_typeof(a)='object' AND jsonb_typeof(b)='object' THEN
            IF (SELECT count(*)<=100 FROM jsonb_object_keys(a)) AND (SELECT count(*)<=100 FROM jsonb_object_keys(b))
                AND NOT EXISTS(SELECT FROM jsonb_object_keys(a||b) keys(id) WHERE id !~ '^[a-zA-Z0-9_.:-]{1,160}$') THEN
                FOR k IN SELECT jsonb_object_keys(a||b) LOOP
                    result := result || public.audit_delta(field||'.'||public.audit_object_key('object',to_jsonb(k)),
                        a->k,b->k,'AllocationCents');
                END LOOP;
            END IF;
        END IF;
    END IF;
    IF result='{}' THEN RETURN public.audit_delta(field,original_a,original_b); END IF;
    RETURN result;
END
$$;

-- Only known schema keys may become paths. Extension keys can contain personal
-- information themselves; a change to those fields is recorded as Other.
CREATE FUNCTION audit_payload_delta(a jsonb,b jsonb,prefix text DEFAULT 'data.') RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE
    fields text[];
    k text;
    result jsonb := '{}';
BEGIN
    IF a IS NOT DISTINCT FROM b THEN RETURN result; END IF;
    IF coalesce(jsonb_typeof(nullif(a,'null')),'object')<>'object'
        OR coalesce(jsonb_typeof(nullif(b,'null')),'object')<>'object' THEN
        RETURN public.audit_delta(prefix||'Other',a,b);
    END IF;
    a := coalesce(nullif(a,'null'),'{}'); b := coalesce(nullif(b,'null'),'{}');
    fields := CASE WHEN prefix='data.' THEN string_to_array(
        'Label Date Bar Wallet Account To Contact Method Category Reference Note Phase Address Unit Variant Status Filename File Amount Pieces Number PDF DOCX ImportNote BalanceOrder PostingOrder Retired Lines Allocations Fields',' ')
        ELSE string_to_array('countScope countMode saleQuantity unitCents suggestedFloatCents due revision lifecycle birth IBAN holder legal reason provider service pledge previous sourceColumn sheet cell distinct suggestedBar suggestedPieces lifecycleReason unitReason masterInactive reporting uploadDevice sha256',' ') END;
    FOREACH k IN ARRAY fields LOOP
        IF a->k IS DISTINCT FROM b->k THEN
            IF k='Fields' THEN
                result := result || public.audit_payload_delta(a->k,b->k,'data.Fields.');
            ELSIF k IN ('Lines','Allocations') THEN
                result := result || public.audit_collection_delta(prefix||k,a->k,b->k);
            ELSE
                result := result || public.audit_delta(prefix||k,a->k,b->k);
            END IF;
        END IF;
    END LOOP;
    RETURN result || public.audit_delta(prefix||'Other',nullif(a-fields,'{}'),nullif(b-fields,'{}'));
END
$$;
-- End of payload projection.

-- Record oversized private documents by presence/change, without materialising
-- their bytes as hex/base64 text during JSON projection.
CREATE FUNCTION audit_private_delta(field text,old_present boolean,new_present boolean) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
    SELECT jsonb_build_object(field,jsonb_build_object(
        'old_value',CASE WHEN old_present THEN '***REDACTED***' END,
        'new_value',CASE WHEN new_present THEN '***REDACTED***' END))
$$;

CREATE FUNCTION capture_audit_change() RETURNS trigger LANGUAGE plpgsql
SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE
    a jsonb := '{}';
    b jsonb := '{}';
    item jsonb;
    delta jsonb := '{}';
    col text;
    event_id uuid;
    subject_parts text[] := '{}';
    actor_name text := nullif(current_setting('bonfire.actor',true),'');
    verb text := CASE TG_OP WHEN 'INSERT' THEN 'CREATE' ELSE TG_OP END;
BEGIN
    -- Do not read OLD on INSERT as a fallback for the actor; the stored row's
    -- owner is not necessarily the person performing the current operation.
    IF actor_name IS NULL THEN
        SELECT d.username INTO actor_name FROM public.devices d
        WHERE d.id=nullif(current_setting('bonfire.device',true),'')::uuid;
    END IF;
    IF TG_TABLE_NAME IN ('entries','directory','template_library','operations') THEN
        delta := public.audit_payload_delta(OLD.data,NEW.data);
        OLD.data := NULL; NEW.data := NULL;
    END IF;
    IF TG_TABLE_NAME='originals' THEN
        IF OLD.pdf IS DISTINCT FROM NEW.pdf THEN
            delta := delta || public.audit_private_delta('pdf',OLD.pdf IS NOT NULL,NEW.pdf IS NOT NULL);
        END IF;
        IF OLD.docx IS DISTINCT FROM NEW.docx THEN
            delta := delta || public.audit_private_delta('docx',OLD.docx IS NOT NULL,NEW.docx IS NOT NULL);
        END IF;
        OLD.pdf := NULL; NEW.pdf := NULL; OLD.docx := NULL; NEW.docx := NULL;
    END IF;
    IF TG_TABLE_NAME IN ('originals','period_closures','event_closures') THEN
        IF OLD.snapshot IS DISTINCT FROM NEW.snapshot THEN
            delta := delta || public.audit_private_delta('snapshot',OLD.snapshot IS NOT NULL,NEW.snapshot IS NOT NULL);
        END IF;
        OLD.snapshot := NULL; NEW.snapshot := NULL;
    END IF;
    IF TG_TABLE_NAME='donation_reports' THEN
        IF OLD.payload IS DISTINCT FROM NEW.payload THEN
            delta := delta || public.audit_private_delta('payload',OLD.payload IS NOT NULL,NEW.payload IS NOT NULL);
        END IF;
        OLD.payload := NULL; NEW.payload := NULL;
    END IF;
    IF TG_OP<>'INSERT' THEN a := to_jsonb(OLD); END IF;
    IF TG_OP<>'DELETE' THEN b := to_jsonb(NEW); END IF;
    item := CASE WHEN TG_OP='DELETE' THEN a ELSE b END;

    FOR col IN SELECT jsonb_object_keys(a||b) LOOP
        IF a->col IS DISTINCT FROM b->col THEN
            IF TG_TABLE_NAME='fiscal_years' AND col='name' AND
                coalesce(a->>'name','2000') ~ '^[0-9]{4}$' AND coalesce(b->>'name','2000') ~ '^[0-9]{4}$' THEN
                delta := delta || jsonb_build_object(col,jsonb_build_object('old_value',a->col,'new_value',b->col));
            ELSE
                delta := delta || public.audit_delta(col,a->col,b->col);
            END IF;
        END IF;
    END LOOP;
    IF TG_OP='UPDATE' AND delta='{}' THEN RETURN NULL; END IF;
    IF TG_TABLE_NAME='event_records' AND TG_OP='UPDATE' AND a->>'deleted_at' IS NULL AND b->>'deleted_at' IS NOT NULL THEN
        verb := 'DELETE';
    END IF;
    event_id := CASE TG_TABLE_NAME
        WHEN 'event_records' THEN CASE WHEN TG_OP<>'DELETE' THEN (item->>'id')::uuid END
        WHEN 'template_library' THEN (item->>'source_event')::uuid
        WHEN 'period_closures' THEN (item->>'source_event')::uuid
        ELSE (item->>'event')::uuid END;
    IF TG_TABLE_NAME='donation_report_steps' THEN
        SELECT r.event INTO event_id FROM public.donation_reports r WHERE r.id=(item->>'report')::uuid;
    END IF;
    FOREACH col IN ARRAY TG_ARGV LOOP
        subject_parts := array_append(subject_parts,CASE WHEN col='username' OR TG_TABLE_NAME='users'
            THEN public.audit_actor_id(item->>col) ELSE public.audit_object_key('object',item->col) END);
    END LOOP;
    INSERT INTO public.audit(at,event,username,action,subject,entity_type,changes)
        VALUES(clock_timestamp(),event_id,coalesce(actor_name,'database/'||session_user),verb,
            array_to_string(subject_parts,':'),TG_TABLE_NAME,delta);
    RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION capture_audit_change() FROM PUBLIC;

-- Register every authoritative mutable store. Entry kinds and UI routes share
-- these triggers. Append-only derived journal/price history and transient login
-- challenges have their own evidence or lifetime and do not duplicate this log.
CREATE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON entries FOR EACH ROW EXECUTE FUNCTION capture_audit_change('id');
CREATE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON directory FOR EACH ROW EXECUTE FUNCTION capture_audit_change('id');
CREATE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON operations FOR EACH ROW EXECUTE FUNCTION capture_audit_change('id');
CREATE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON event_records FOR EACH ROW EXECUTE FUNCTION capture_audit_change('id');
CREATE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON fiscal_years FOR EACH ROW EXECUTE FUNCTION capture_audit_change('id');
CREATE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON fire_accounts FOR EACH ROW EXECUTE FUNCTION capture_audit_change('id');
CREATE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON fire_account_links FOR EACH ROW EXECUTE FUNCTION capture_audit_change('local_id');
CREATE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON fire_year_counts FOR EACH ROW EXECUTE FUNCTION capture_audit_change('year','account');
CREATE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON wallet_catalog FOR EACH ROW EXECUTE FUNCTION capture_audit_change('id');
CREATE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON event_catalog_wallets FOR EACH ROW EXECUTE FUNCTION capture_audit_change('wallet');
CREATE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON wallet_batch_receipts FOR EACH ROW EXECUTE FUNCTION capture_audit_change('request');
CREATE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON wallet_receipt_revisions FOR EACH ROW EXECUTE FUNCTION capture_audit_change('request');
CREATE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON originals FOR EACH ROW EXECUTE FUNCTION capture_audit_change('number');
CREATE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON print_log FOR EACH ROW EXECUTE FUNCTION capture_audit_change('id');
CREATE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON entry_removals FOR EACH ROW EXECUTE FUNCTION capture_audit_change('target');
CREATE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON event_closures FOR EACH ROW EXECUTE FUNCTION capture_audit_change('event','version');
CREATE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON period_closures FOR EACH ROW EXECUTE FUNCTION capture_audit_change('id');
CREATE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON template_library FOR EACH ROW EXECUTE FUNCTION capture_audit_change('id');
CREATE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON donation_reports FOR EACH ROW EXECUTE FUNCTION capture_audit_change('id');
CREATE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON donation_report_steps FOR EACH ROW EXECUTE FUNCTION capture_audit_change('seq');
CREATE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON users FOR EACH ROW EXECUTE FUNCTION capture_audit_change('name');
CREATE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON grants_event FOR EACH ROW EXECUTE FUNCTION capture_audit_change('username');
CREATE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON sessions FOR EACH ROW EXECUTE FUNCTION capture_audit_change('public_id');
CREATE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON passkeys FOR EACH ROW EXECUTE FUNCTION capture_audit_change('id');
CREATE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON recovery_codes FOR EACH ROW EXECUTE FUNCTION capture_audit_change('audit_id');
CREATE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON devices FOR EACH ROW EXECUTE FUNCTION capture_audit_change('id');
CREATE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON backup_history FOR EACH ROW EXECUTE FUNCTION capture_audit_change('id');

-- The original schema uses the login as the account ID. Preserve reserved
-- operational actors, pseudonymise other identifiers (including login emails).
-- Applying this on INSERT protects legacy semantic events and worker writes.
CREATE FUNCTION audit_actor_id(actor text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog AS $$
    -- A no-at-sign login cannot contain '#', so a raw authenticated account
    -- cannot impersonate a displayed pseudonym. Projections can run twice.
    SELECT CASE WHEN actor IN ('leitung','System','Operator','database/bonfire','database/bonfire_runtime','database/postgres')
        OR actor ~ '^user#[0-9a-f]{64}$' THEN actor
        ELSE 'user#'||encode(sha256(convert_to('user:'||to_jsonb(actor)::text,'UTF8')),'hex') END
$$;
CREATE FUNCTION audit_normalize_identity() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
    IF NEW.entity_type IS NULL AND (NEW.subject=NEW.username OR position('@' in NEW.subject)>0 OR
        starts_with(NEW.action,'grant ') OR starts_with(NEW.action,'revoke ') OR
        split_part(NEW.action,' · ',1) IN ('Benutzer angelegt','Benutzer zugewiesen','Kontodaten bearbeitet',
        'Benutzer gesperrt','Benutzer wieder aktiviert','Sitzungen widerrufen','Passwort zurückgesetzt',
        'Zweiter Faktor und Recoverycodes zurückgesetzt','Startpasswort geändert','Zugriff zugewiesen','Zugriff entzogen')) THEN
        NEW.subject := public.audit_actor_id(NEW.subject);
    END IF;
    NEW.username := public.audit_actor_id(NEW.username);
    RETURN NEW;
END
$$;
CREATE TRIGGER audit_normalize BEFORE INSERT ON audit FOR EACH ROW EXECUTE FUNCTION audit_normalize_identity();
