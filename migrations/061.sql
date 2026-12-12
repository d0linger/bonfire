-- Erasure of a contact whose retention period has ended (docs/DATENSCHUTZ.md).
-- The operator stops the app first, so no booking can name the contact while
-- this runs.
-- Editing a contact keeps its earlier revisions in operations, so the
-- interface alone cannot erase one. Only the database owner runs this, from
-- the host; the application roles cannot call it.
--
-- The contact keeps its identity, so bookings that name it still resolve. Its
-- current row, every earlier revision and a legacy row before the directory
-- existed lose name, address, birth date and every other detail, and the
-- contact is archived. Bookings, issued originals and donation reports keep
-- their own copies for as long as their fiscal year is retained.
CREATE FUNCTION erase_contact(contact text) RETURNS bigint
LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE
    erased jsonb;
    changed bigint;
    n bigint;
BEGIN
    SELECT jsonb_strip_nulls(jsonb_build_object(
            'Label','Gelöscht · '||left(contact,8),
            'Date',data->'Date',
            'Retired',true,
            'Fields',jsonb_build_object('lifecycle','Archiviert','lifecycleReason','Nach Ablauf der Aufbewahrung gelöscht')))
        INTO erased FROM directory WHERE id=contact FOR UPDATE;
    IF erased IS NULL THEN
        RAISE EXCEPTION 'There is no contact %.', contact;
    END IF;
    -- Bookings are kept for 7 years after the end of their calendar year
    -- (§ 132 BAO), and so is the contact they name.
    -- A removed or rebooked booking keeps its earlier versions in
    -- journal_history and operations, and they count as well.
    IF EXISTS(SELECT FROM (SELECT data FROM entries UNION ALL SELECT data FROM journal_history
                UNION ALL SELECT data FROM operations WHERE kind<>'contact') AS b(data)
            WHERE data->>'Contact'=contact
            AND left(data->>'Date',4)>(extract(year FROM current_date)::int-8)::text) THEN
        RAISE EXCEPTION 'A booking of the last 7 years names contact %.', contact;
    END IF;
    -- The automatic change records name the operator, as host restores do.
    PERFORM set_config('bonfire.actor','service/operator',true);
    UPDATE directory SET revision=revision+1,data=erased WHERE id=contact;
    UPDATE operations SET data=erased WHERE kind='contact' AND target=contact AND data IS DISTINCT FROM erased;
    GET DIAGNOSTICS changed = ROW_COUNT;
    UPDATE entries SET data=erased WHERE kind='contact' AND id=contact AND data IS DISTINCT FROM erased;
    GET DIAGNOSTICS n = ROW_COUNT;
    INSERT INTO audit(username,action,subject) VALUES('service/operator','Kontakt nach Ablauf der Aufbewahrung gelöscht',contact);
    RETURN changed+n+1;
END
$$;
REVOKE ALL ON FUNCTION erase_contact(text) FROM PUBLIC;
