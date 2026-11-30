-- Machine identities contain '/', which never occurs in a valid non-email
-- login. A personal account called System or Operator gets a normal user ID.
CREATE OR REPLACE FUNCTION audit_actor_id(actor text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog AS $$
    SELECT CASE WHEN actor IN ('leitung','service/system','service/operator',
        'legacy/System','legacy/Operator','database/bonfire','database/bonfire_runtime','database/postgres')
        OR actor ~ '^user#[0-9a-f]{64}$' THEN actor
        ELSE 'user#'||encode(sha256(convert_to('user:'||to_jsonb(actor)::text,'UTF8')),'hex') END
$$;

-- Sealed rows and worker receipts from older releases used the same spelling
-- for personal and operational actors. Do not assign either identity to them.
CREATE FUNCTION audit_stored_actor_id(actor text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog AS $$
    SELECT CASE WHEN actor IN ('System','Operator') THEN 'legacy/'||actor
        ELSE public.audit_actor_id(actor) END
$$;
