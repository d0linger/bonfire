-- Which audit rows name an account in their subject is decided by the row's
-- own data, not by the subject's shape. A subject equal to the actor's login
-- is an account unless the row is a workspace action (an edit or a
-- reopening) whose subject is its own workspace. Accounts named
-- like numbers or UUIDs before reservedLogin refused such names are
-- pseudonymized again in their self-service rows, and a decision disclosure
-- keeps the decision it opened.
CREATE FUNCTION audit_subject_is_account(action text, subject text, username text, entity_type text, workspace uuid) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
    SELECT entity_type IS NULL AND action IS DISTINCT FROM 'Decision explanation viewed' AND (
        (subject=username AND NOT (subject=workspace::text AND (
            split_part(action,' · ',1) IN ('Veranstaltung bearbeitet','Arbeitsbereich wieder geöffnet')
            OR starts_with(action,'reopen ')))) OR
        position('@' in subject)>0 OR
        starts_with(action,'grant ') OR starts_with(action,'revoke ') OR
        split_part(action,' · ',1) IN ('Benutzer angelegt','Benutzer zugewiesen','Kontodaten bearbeitet',
        'Benutzer gesperrt','Benutzer wieder aktiviert','Sitzungen widerrufen','Passwort zurückgesetzt',
        'Zweiter Faktor und Recoverycodes zurückgesetzt','Startpasswort geändert','Zugriff zugewiesen','Zugriff entzogen'))
$$;

CREATE OR REPLACE FUNCTION audit_normalize_identity() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
    IF public.audit_subject_is_account(NEW.action,NEW.subject,NEW.username,NEW.entity_type,NEW.event) THEN
        NEW.subject := public.audit_actor_id(NEW.subject);
    END IF;
    NEW.username := public.audit_actor_id(NEW.username);
    RETURN NEW;
END
$$;

DROP FUNCTION audit_subject_is_account(text,text,text,text);
