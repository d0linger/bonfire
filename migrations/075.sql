-- Whose sign-in needs a second step after the password: the choice of each
-- account, required for administrators, for everyone who books, or for the
-- accounts an administrator chose. The server holds the same list (secondSteps).
ALTER TABLE session_policy ADD COLUMN second_step text NOT NULL DEFAULT 'voluntary'
    CHECK (second_step IN ('voluntary','admins','writers','chosen'));
-- The last day an account that needs one and has none signs in with its password
-- alone. It is set at the first sign-in that asks for one, and empty again once
-- it is set up. factor_chosen marks the accounts of the rule 'chosen'.
ALTER TABLE users ADD COLUMN factor_due date, ADD COLUMN factor_chosen boolean NOT NULL DEFAULT false;
-- Whom an administrator ticks or unticks, or gives more time, is an account like
-- in the other actions about one: the log keeps its sealed ID and shows its
-- label (from 062).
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
        'Zweiter Faktor und Recoverycodes zurückgesetzt','Startpasswort geändert','Zugriff zugewiesen','Zugriff entzogen',
        'Zugriffsende erreicht','Zweiter Schritt beim Anmelden verlangt','Zweiter Schritt beim Anmelden nicht mehr verlangt',
        'Zeit für den zweiten Schritt verlängert'))
$$;
