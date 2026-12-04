-- Keep the lightweight representation beside the file. A ledger read can
-- then use the stored metadata without loading the out-of-line JSONB body.
CREATE FUNCTION attachment_summary(body jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SET search_path=pg_catalog AS $$
    SELECT (body - 'File') || CASE WHEN coalesce(body->>'File','') <> ''
        THEN '{"FileAvailable":true}'::jsonb ELSE '{"FileAvailable":false}'::jsonb END
$$;

ALTER TABLE entries ADD COLUMN attachment_metadata jsonb GENERATED ALWAYS AS
    (CASE WHEN kind='attachment' THEN attachment_summary(data) END) STORED;
ALTER TABLE operations ADD COLUMN attachment_metadata jsonb GENERATED ALWAYS AS
    (CASE WHEN outcome='Konflikt' AND kind IN ('attachment','attachment-file')
        THEN attachment_summary(data) END) STORED;

CREATE VIEW online_settlement_entries WITH (security_invoker=true) AS
    SELECT event,id,revision,device,kind,data FROM settlement_entries WHERE kind<>'attachment'
    UNION ALL
    SELECT event,id,revision,device,kind,
        (attachment_metadata-'PostingOrder'-'BalanceOrder') || jsonb_strip_nulls(jsonb_build_object(
            'PostingOrder',cash_order::text,'BalanceOrder',balance_order::text))
    FROM entries WHERE kind='attachment';
