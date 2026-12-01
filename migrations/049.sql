-- 1. Price approval states are fixed values, kept readable in audit diffs.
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
    IF field='kind' AND t=ANY(string_to_array('income expense refund deposit deposit-return transfer outlay reimbursement card fee payout cashback donation sponsorship payment presale price contact bar wallet shift count plan supply skim return opening actual period template attachment attachment-file original dispatch organization handover import-source account paper reserve source-question',' ')) THEN RETURN v; END IF;
    IF (field='data.Fields.countScope' AND t IN ('all','wallet')) OR
       (field='data.Fields.countMode' AND t IN ('amount','pieces')) OR
       (field='data.Phase' AND t IN ('Anfang','Ende','Zwischenstand')) OR
       (field='data.Fields.lifecycle' AND t IN ('Archiviert','Wiederhergestellt')) OR
       (field='data.Status' AND t IN ('Entwurf','Freigegeben')) OR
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
--    caller read explanations: where statements or durations are logged,
--    keep log_parameter_max_length and log_parameter_max_length_on_error at
--    0. Only bonfire_disclosure may call it.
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
