-- 1. Device heartbeats (last_seen) and replay positions (last_seq) no longer
--    produce audit diffs. Lifecycle fields such as sealed and incident_state
--    are still recorded, also when the same update moves the bookkeeping.
CREATE OR REPLACE FUNCTION capture_audit_change() RETURNS trigger LANGUAGE plpgsql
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
        IF TG_TABLE_NAME IN ('entries','operations') THEN
            delta := public.audit_typed_payload_delta(OLD.data,NEW.data,OLD.kind,NEW.kind);
        ELSE
            delta := public.audit_typed_payload_delta(OLD.data,NEW.data,NULL,NULL);
        END IF;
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
        -- Device heartbeats and replay positions are bookkeeping, not changes.
        CONTINUE WHEN TG_TABLE_NAME='devices' AND col IN ('last_seen','last_seq');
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

-- 2. A subject that is shaped like an object reference (a number such as a
--    decision ID, or a UUID such as a workspace) is never classified as an
--    account by equality with the actor's login. New logins cannot take
--    these shapes (reservedLogin); this rule covers older accounts and rows.
CREATE OR REPLACE FUNCTION audit_subject_is_account(action text, subject text, username text, entity_type text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
    SELECT entity_type IS NULL AND action IS DISTINCT FROM 'Decision explanation viewed' AND (
        (subject=username AND subject !~ '^[0-9]+$'
            AND subject !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') OR
        position('@' in subject)>0 OR
        starts_with(action,'grant ') OR starts_with(action,'revoke ') OR
        split_part(action,' · ',1) IN ('Benutzer angelegt','Benutzer zugewiesen','Kontodaten bearbeitet',
        'Benutzer gesperrt','Benutzer wieder aktiviert','Sitzungen widerrufen','Passwort zurückgesetzt',
        'Zweiter Faktor und Recoverycodes zurückgesetzt','Startpasswort geändert','Zugriff zugewiesen','Zugriff entzogen'))
$$;

-- 3. Disclosure is reachable only through the dedicated bonfire_disclosure
--    role (created by configureRuntime), not through the general runtime
--    role, so SQL run through the runtime connection cannot read evidence.
--    The function itself proves a live administrator session from the raw
--    session token (the database keeps only its SHA-256) and commits the
--    receipt in the same statement that returns the text.
DROP FUNCTION disclose_decision_explanation(bigint,text);
CREATE FUNCTION disclose_decision_explanation(decision bigint, session_token text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
    viewer text;
    text_out text;
BEGIN
    SELECT u.name INTO viewer FROM public.sessions s JOIN public.users u ON u.name=s.username
        WHERE s.token=sha256(convert_to(session_token,'UTF8')) AND s.expires>clock_timestamp()
          AND u.active AND u.role='Admin' AND NOT u.password_change_required;
    IF viewer IS NULL THEN
        RAISE EXCEPTION 'only an active administrator session can view decision explanations';
    END IF;
    SELECT e.explanation INTO text_out FROM public.decision_evidence e WHERE e.audit_id=decision;
    IF text_out IS NULL THEN RETURN NULL; END IF;
    INSERT INTO public.audit(event,username,action,subject)
        SELECT a.event,viewer,'Decision explanation viewed',a.id::text FROM public.audit a WHERE a.id=decision;
    RETURN text_out;
END
$$;
REVOKE ALL ON FUNCTION disclose_decision_explanation(bigint,text) FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT FROM pg_roles WHERE rolname='bonfire_disclosure') THEN
        GRANT EXECUTE ON FUNCTION disclose_decision_explanation(bigint,text) TO bonfire_disclosure;
    END IF;
END
$$;
