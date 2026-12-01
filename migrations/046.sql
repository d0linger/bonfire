-- One definition of "this audit row names an account in its subject". The
-- insert trigger pseudonymizes such subjects; the audit feed applies the same
-- test to rows sealed before migration 038, which still hold raw logins. A
-- decision disclosure names the decision it opened, never an account, even
-- when an administrator's login looks like a decision ID.
CREATE FUNCTION audit_subject_is_account(action text, subject text, username text, entity_type text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
    SELECT entity_type IS NULL AND action IS DISTINCT FROM 'Decision explanation viewed' AND (
        subject=username OR position('@' in subject)>0 OR
        starts_with(action,'grant ') OR starts_with(action,'revoke ') OR
        split_part(action,' · ',1) IN ('Benutzer angelegt','Benutzer zugewiesen','Kontodaten bearbeitet',
        'Benutzer gesperrt','Benutzer wieder aktiviert','Sitzungen widerrufen','Passwort zurückgesetzt',
        'Zweiter Faktor und Recoverycodes zurückgesetzt','Startpasswort geändert','Zugriff zugewiesen','Zugriff entzogen'))
$$;

CREATE OR REPLACE FUNCTION audit_normalize_identity() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
    IF public.audit_subject_is_account(NEW.action,NEW.subject,NEW.username,NEW.entity_type) THEN
        NEW.subject := public.audit_actor_id(NEW.subject);
    END IF;
    NEW.username := public.audit_actor_id(NEW.username);
    RETURN NEW;
END
$$;
