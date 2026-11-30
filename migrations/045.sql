-- Older releases also kept the free-text reason of a device incident in
-- devices.incident and of a reopened period in period_closures.reopened_reason,
-- both readable by the runtime role. Move every remaining reason into the
-- protected decision store as a new sealed decision, so it is read only
-- through the audited disclosure, then remove the plaintext. Existing sealed
-- audit rows are not changed. devices.incident keeps a nonempty marker,
-- because number reports use it to show unresolved numbers. The audit
-- trigger records both updates with redacted values.
DO $$
DECLARE
    r record;
    withheld constant text := 'Sensitive detail withheld.';
BEGIN
    -- Older writers capped incident reasons at 1000 bytes and reopen reasons
    -- at the 64 KiB request body. Stop rather than shorten anything else.
    IF EXISTS (SELECT FROM public.devices WHERE octet_length(incident)>65536)
        OR EXISTS (SELECT FROM public.period_closures WHERE octet_length(reopened_reason)>65536) THEN
        RAISE EXCEPTION 'a stored reason exceeds 64 KiB; move it manually before upgrading';
    END IF;
    FOR r IN SELECT d.id, d.event, d.incident FROM public.devices d
        WHERE btrim(coalesce(d.incident,'')) <> '' AND d.incident <> withheld
          -- Since migration 039 the same reason is already protected evidence.
          AND NOT EXISTS (SELECT FROM public.audit a JOIN public.decision_evidence e ON e.audit_id=a.id
                          WHERE a.subject=d.id::text AND e.explanation=d.incident)
    LOOP
        PERFORM public.record_audit_decision(r.event, 'legacy/System',
            'Begründung geschützt · Vorfall · '||withheld, r.id::text,
            r.incident);
    END LOOP;
    UPDATE public.devices SET incident=withheld WHERE btrim(coalesce(incident,'')) <> '' AND incident <> withheld;

    FOR r IN SELECT p.period_id, p.source_event, p.reopened_reason FROM public.period_closures p
        WHERE btrim(coalesce(p.reopened_reason,'')) <> ''
    LOOP
        PERFORM public.record_audit_decision((SELECT e.id FROM public.events e WHERE e.id=r.source_event), 'legacy/System',
            'Begründung geschützt · Periode wieder geöffnet · '||withheld, r.period_id,
            r.reopened_reason);
    END LOOP;
    UPDATE public.period_closures SET reopened_reason=NULL WHERE reopened_reason IS NOT NULL;
END
$$;
