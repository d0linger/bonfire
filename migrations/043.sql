-- Plaintext decision evidence is readable only through an audited disclosure.
-- The general runtime role keeps the audit_id column so feeds and device
-- snapshots can show that evidence exists; seal recomputation runs with the
-- owner's rights and returns only a digest.
ALTER FUNCTION audit_row_hash(bytea,text,bigint,audit,bigint,boolean) SECURITY DEFINER;
REVOKE ALL ON FUNCTION audit_row_hash(bytea,text,bigint,audit,bigint,boolean) FROM PUBLIC;

CREATE FUNCTION disclose_decision_explanation(decision bigint, viewer text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
    text_out text;
BEGIN
    -- The receipt names the actor the application authenticated for this
    -- transaction, never a name chosen by the caller.
    IF viewer IS NULL OR viewer IS DISTINCT FROM nullif(current_setting('bonfire.actor',true),'') THEN
        RAISE EXCEPTION 'disclosure viewer does not match the transaction actor';
    END IF;
    -- Explanations belong to the installation-wide audit log, which only
    -- active administrators read.
    IF NOT EXISTS (SELECT FROM public.users u WHERE u.name=viewer AND u.role='Admin' AND u.active) THEN
        RAISE EXCEPTION 'only an active administrator can view decision explanations';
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
    IF EXISTS (SELECT FROM pg_roles WHERE rolname='bonfire_runtime') THEN
        REVOKE SELECT ON decision_evidence FROM bonfire_runtime;
        GRANT SELECT(audit_id) ON decision_evidence TO bonfire_runtime;
        GRANT EXECUTE ON FUNCTION disclose_decision_explanation(bigint,text) TO bonfire_runtime;
        GRANT EXECUTE ON FUNCTION audit_row_hash(bytea,text,bigint,audit,bigint,boolean) TO bonfire_runtime;
    END IF;
END
$$;
