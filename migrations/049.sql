-- 1. Price approval states are fixed values. They stay readable in audit
--    diffs only for price entries, each side by its own kind; for every other
--    kind and for untyped payloads a status stays masked, as audit_safe_value
--    (which has no kind) masks it.
CREATE OR REPLACE FUNCTION audit_typed_payload_delta(a jsonb,b jsonb,old_kind text,new_kind text) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE
    result jsonb := public.audit_payload_delta(a,b);
    old_to jsonb := nullif(a->'To','null');
    new_to jsonb := nullif(b->'To','null');
BEGIN
    IF result ? 'data.To' THEN
        result := result || jsonb_build_object('data.To',jsonb_build_object(
            'old_value',CASE WHEN old_to IS NULL THEN NULL
                WHEN coalesce(old_kind,'')='period' THEN public.audit_safe_value('data.To',old_to)
                WHEN jsonb_typeof(old_to) IN ('string','number') AND old_to #>> '{}'<>'' THEN to_jsonb(public.audit_object_key('object',old_to))
                WHEN old_to #>> '{}'='' THEN old_to ELSE '"***REDACTED***"' END,
            'new_value',CASE WHEN new_to IS NULL THEN NULL
                WHEN coalesce(new_kind,'')='period' THEN public.audit_safe_value('data.To',new_to)
                WHEN jsonb_typeof(new_to) IN ('string','number') AND new_to #>> '{}'<>'' THEN to_jsonb(public.audit_object_key('object',new_to))
                WHEN new_to #>> '{}'='' THEN new_to ELSE '"***REDACTED***"' END));
    END IF;
    IF result ? 'data.Status' THEN
        result := result || jsonb_build_object('data.Status',jsonb_build_object(
            'old_value',CASE WHEN coalesce(old_kind,'')='price' AND jsonb_typeof(a)='object'
                AND a->'Status' IN ('"Entwurf"'::jsonb,'"Freigegeben"'::jsonb) THEN a->'Status'
                ELSE result->'data.Status'->'old_value' END,
            'new_value',CASE WHEN coalesce(new_kind,'')='price' AND jsonb_typeof(b)='object'
                AND b->'Status' IN ('"Entwurf"'::jsonb,'"Freigegeben"'::jsonb) THEN b->'Status'
                ELSE result->'data.Status'->'new_value' END));
    END IF;
    RETURN result;
END
$$;

-- 2. The second-factor failure count starts over after 24 elapsed hours, not
--    one calendar day, which a daylight-saving change can shorten.
CREATE OR REPLACE FUNCTION record_otp_failure(k bytea, account text) RETURNS timestamptz
LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE
    n integer;
    until timestamptz;
BEGIN
    INSERT INTO public.otp_failures AS f(identity,failures,updated_at) VALUES (k,1,clock_timestamp())
    ON CONFLICT (identity) DO UPDATE SET
        failures=CASE WHEN f.updated_at<clock_timestamp()-interval '24 hours' THEN 1 ELSE f.failures+1 END,
        updated_at=clock_timestamp()
    RETURNING failures INTO n;
    IF n < 10 THEN
        RETURN NULL;
    END IF;
    -- Cap the exponent first: a large count must not overflow the interval
    -- and roll back the failure it records.
    until := clock_timestamp()+least(interval '1 hour', interval '1 minute'*power(2,least((n-10)/5,6)));
    UPDATE public.otp_failures SET locked_until=until WHERE identity=k;
    INSERT INTO public.audit(username,action,subject)
        VALUES (account,'Zweiter Faktor vorübergehend gesperrt',account);
    RETURN until;
END
$$;

-- 3. manage writes the workspace reopening as
--    "Arbeitsbereich wieder geöffnet <marker>" (space, not " · "), so match
--    the action by its prefix.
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
        'Benutzer gesperrt','Benutzer wieder aktiviert','Sitzungen widerrufen','Passwort zurückgesetzt',
        'Zweiter Faktor und Recoverycodes zurückgesetzt','Startpasswort geändert','Zugriff zugewiesen','Zugriff entzogen'))
$$;

-- 4. The disclosure function receives the session's stored SHA-256 digest,
--    never the session cookie, so a logged parameter cannot sign anyone in.
--    While the session lives, the digest still lets a bonfire_disclosure
--    caller read explanations, so the app sends it only as a bind value and
--    migrate pins parameter logging off for the app roles (permissions.go).
--    Only bonfire_disclosure may call it.
DROP FUNCTION disclose_decision_explanation(bigint,text);
CREATE FUNCTION disclose_decision_explanation(decision bigint, session_digest bytea) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
    viewer text;
    text_out text;
BEGIN
    SELECT u.name INTO viewer FROM public.sessions s JOIN public.users u ON u.name=s.username
        WHERE s.token=session_digest AND s.expires>clock_timestamp()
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
REVOKE ALL ON FUNCTION disclose_decision_explanation(bigint,bytea) FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT FROM pg_roles WHERE rolname='bonfire_disclosure') THEN
        GRANT EXECUTE ON FUNCTION disclose_decision_explanation(bigint,bytea) TO bonfire_disclosure;
    END IF;
END
$$;

-- 5. The second-factor admission check compares with clock_timestamp(), so it
--    is VOLATILE: each call must read the current time.
CREATE OR REPLACE FUNCTION otp_attempt_allowed(k bytea) RETURNS boolean
LANGUAGE sql VOLATILE SET search_path=pg_catalog,public,pg_temp AS $$
    SELECT NOT EXISTS (SELECT FROM public.otp_failures WHERE identity=k AND locked_until>clock_timestamp())
$$;
