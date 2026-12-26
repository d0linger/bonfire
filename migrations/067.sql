-- Erasing a contact erases its duplicates as well (December 2026).
--
-- Merging two contacts archives the duplicate with its own name, address and
-- birth date. erase_contact changed only the contact it was given, so those
-- details stayed. It now takes every contact merged with it as well, and
-- checks the retention period of each before it changes any.

-- A duplicate restored since is a contact of its own again. Its link to the
-- contact kept ends with the restore from now on (server/sync.go); here it
-- ends for those restored after their last merge, archived again or not. Both
-- write the audit log while they hold the contact, so its numbers say which
-- came later; the times are only those at which their transactions began. A
-- merge still under way in the former version ends first, and then counts.
DO $$
BEGIN
    LOCK TABLE directory IN EXCLUSIVE MODE;
    PERFORM set_config('bonfire.actor','service/operator',true);
    UPDATE directory d SET revision=revision+1,data=data #- '{Fields,mergedInto}'
    WHERE d.data->'Fields' ? 'mergedInto' AND EXISTS(SELECT FROM operations o
        JOIN audit r ON r.action='Wiederhergestellt' AND r.subject=o.id::text
        WHERE o.kind='contact' AND o.target=d.id
          AND r.id>(SELECT max(a.id) FROM audit a WHERE a.action='Kontakt zusammengeführt' AND a.subject=d.id));
END
$$;

-- A contact and all merged with it, directly or through another: one person,
-- whichever of the contacts is given, the one kept or a duplicate. The operator
-- lists them with this before an erasure.
CREATE FUNCTION contact_with_duplicates(contact text) RETURNS SETOF text
LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
    WITH RECURSIVE same(id,kept) AS (
        SELECT d.id,d.data->'Fields'->>'mergedInto' FROM directory d WHERE d.id=contact
        UNION
        SELECT d.id,d.data->'Fields'->>'mergedInto' FROM same
            JOIN directory d ON d.id=same.kept OR d.data->'Fields'->>'mergedInto'=same.id)
    SELECT id FROM same
$$;
REVOKE ALL ON FUNCTION contact_with_duplicates(text) FROM PUBLIC;

-- After a restore from an older backup the operator repeats the recorded
-- erasures, each for the contacts recorded and no other (only_this): a
-- duplicate that is not recorded had been restored by then, which that backup
-- does not know. All contacts of one erasure go into one statement, so that it
-- erases all of them or, refused for one, none, as it did the first time.
DROP FUNCTION erase_contact(text);
CREATE FUNCTION erase_contact(contact text, only_this boolean DEFAULT false) RETURNS bigint
LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE
    ids text[];
    one text;
    erased jsonb;
    changed bigint := 0;
    n bigint;
BEGIN
    -- Until this is done, nobody merges, restores or changes a contact, or
    -- gives one to a booking: what is listed and checked is what is erased.
    LOCK TABLE directory IN EXCLUSIVE MODE;
    ids := CASE WHEN only_this THEN ARRAY(SELECT id FROM directory WHERE id=contact)
        ELSE ARRAY(SELECT contact_with_duplicates(contact) ORDER BY 1) END;
    IF ids='{}' THEN
        RAISE EXCEPTION 'There is no contact %.', contact;
    END IF;
    -- Bookings are kept for 7 years after the end of their calendar year
    -- (§ 132 BAO), and so is the contact they name.
    -- A removed or rebooked booking keeps its earlier versions in
    -- journal_history and operations, and they count as well.
    SELECT data->>'Contact' INTO one FROM (SELECT data FROM entries UNION ALL SELECT data FROM journal_history
            UNION ALL SELECT data FROM operations WHERE kind<>'contact') AS b(data)
        WHERE data->>'Contact'=ANY(ids)
        AND left(data->>'Date',4)>(extract(year FROM current_date)::int-8)::text LIMIT 1;
    IF FOUND THEN
        RAISE EXCEPTION 'A booking of the last 7 years names contact %.', one;
    END IF;
    -- The automatic change records name the operator, as host restores do.
    PERFORM set_config('bonfire.actor','service/operator',true);
    FOREACH one IN ARRAY ids LOOP
        UPDATE directory SET revision=revision+1,data=jsonb_strip_nulls(jsonb_build_object(
                'Label','Gelöscht · '||left(one,8),
                'Date',data->'Date',
                'Retired',true,
                'Fields',jsonb_build_object('lifecycle','Archiviert','lifecycleReason','Nach Ablauf der Aufbewahrung gelöscht')))
            WHERE id=one RETURNING data INTO erased;
        UPDATE operations SET data=erased WHERE kind='contact' AND target=one AND data IS DISTINCT FROM erased;
        GET DIAGNOSTICS n = ROW_COUNT;
        changed := changed+n+1;
        UPDATE entries SET data=erased WHERE kind='contact' AND id=one AND data IS DISTINCT FROM erased;
        GET DIAGNOSTICS n = ROW_COUNT;
        changed := changed+n;
        INSERT INTO audit(username,action,subject) VALUES('service/operator','Kontakt nach Ablauf der Aufbewahrung gelöscht',one);
    END LOOP;
    -- A duplicate that stays is linked to nobody any more, and the reason it
    -- was archived for no longer names the contact erased. A merge writes both
    -- into the contact alone, never into operations or entries.
    UPDATE directory SET revision=revision+1,data=jsonb_set(data #- '{Fields,mergedInto}','{Fields,lifecycleReason}',
            to_jsonb('Zusammengeführt mit einem gelöschten Kontakt'::text))
        WHERE data->'Fields'->>'mergedInto'=ANY(ids);
    GET DIAGNOSTICS n = ROW_COUNT;
    RETURN changed+n;
END
$$;
REVOKE ALL ON FUNCTION erase_contact(text,boolean) FROM PUBLIC;
