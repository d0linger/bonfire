-- Payload changes of typed rows. Transfer destinations (data.To on non-period
-- kinds) name an account or wallet and receive the same pseudonym as other
-- references. Period entries keep their date-shaped data.To in clear.
CREATE FUNCTION audit_typed_payload_delta(a jsonb,b jsonb,old_kind text,new_kind text) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE
    result jsonb := public.audit_payload_delta(a,b);
    old_to jsonb := nullif(a->'To','null');
    new_to jsonb := nullif(b->'To','null');
BEGIN
    IF NOT result ? 'data.To' THEN RETURN result; END IF;
    RETURN result || jsonb_build_object('data.To',jsonb_build_object(
        'old_value',CASE WHEN old_to IS NULL THEN NULL
            WHEN coalesce(old_kind,'')='period' THEN public.audit_safe_value('data.To',old_to)
            WHEN jsonb_typeof(old_to) IN ('string','number') AND old_to #>> '{}'<>'' THEN to_jsonb(public.audit_object_key('object',old_to))
            WHEN old_to #>> '{}'='' THEN old_to ELSE '"***REDACTED***"' END,
        'new_value',CASE WHEN new_to IS NULL THEN NULL
            WHEN coalesce(new_kind,'')='period' THEN public.audit_safe_value('data.To',new_to)
            WHEN jsonb_typeof(new_to) IN ('string','number') AND new_to #>> '{}'<>'' THEN to_jsonb(public.audit_object_key('object',new_to))
            WHEN new_to #>> '{}'='' THEN new_to ELSE '"***REDACTED***"' END));
END
$$;
