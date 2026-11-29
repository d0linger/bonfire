-- Keep decision text in the restricted evidence store. Only a new semantic
-- event and its explanation can be written together through the runtime role.
CREATE TABLE decision_evidence (
    audit_id bigint PRIMARY KEY REFERENCES audit(id),
    nonce uuid NOT NULL DEFAULT gen_random_uuid(),
    explanation text NOT NULL CHECK (btrim(explanation) <> '' AND octet_length(explanation) <= 65536)
);

CREATE FUNCTION record_audit_decision(workspace uuid, actor text, verb text, object_ref text, reason text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
    WITH recorded AS (
        INSERT INTO public.audit(event,username,action,subject)
        VALUES(workspace,actor,verb,object_ref) RETURNING id
    )
    INSERT INTO public.decision_evidence(audit_id,explanation) SELECT id,reason FROM recorded
$$;
REVOKE ALL ON FUNCTION record_audit_decision(uuid,text,text,text,text) FROM PUBLIC;

-- The existing deferred seal runs after evidence insertion. Reverification
-- recomputes the commitment, detecting alteration, deletion or substitution.
-- A random nonce prevents guessing short reasons from a published checkpoint.
ALTER FUNCTION audit_row_hash(bytea,text,bigint,audit,bigint,boolean) RENAME TO audit_v38_row_hash;
CREATE FUNCTION audit_row_hash(previous bytea,lane text,pos bigint,item audit,journal_bound bigint,with_op boolean)
RETURNS bytea LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
    SELECT CASE WHEN e.audit_id IS NULL THEN h.digest
        ELSE sha256(h.digest || convert_to('BONFIRE decision v1','UTF8') || uuid_send(e.nonce) || convert_to(e.explanation,'UTF8'))
        END
    FROM (SELECT public.audit_v38_row_hash(previous,lane,pos,item,journal_bound,with_op) AS digest) h
    LEFT JOIN public.decision_evidence e ON e.audit_id=item.id
$$;
