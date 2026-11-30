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
