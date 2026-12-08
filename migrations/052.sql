-- An administrator can delete a user account. The row stays: bookings,
-- reviews, devices and the activity log keep referring to it and keep
-- showing its name. A deleted account has no password, second factor,
-- passkey, session or workspace grant, never signs in again and leaves the
-- user list. Its sign-in name stays taken, so old log rows keep one owner.
ALTER TABLE users ADD COLUMN deleted_at timestamptz;
ALTER TABLE users ADD CONSTRAINT users_deleted_inactive CHECK (deleted_at IS NULL OR NOT active);

-- "Benutzer gelöscht" names the deleted account in its subject, which the
-- audit stores pseudonymized like every other account action.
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
        'Benutzer gesperrt','Benutzer wieder aktiviert','Benutzer gelöscht','Sitzungen widerrufen','Passwort zurückgesetzt',
        'Zweiter Faktor und Recoverycodes zurückgesetzt','Startpasswort geändert','Zugriff zugewiesen','Zugriff entzogen'))
$$;
