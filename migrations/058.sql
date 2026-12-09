-- How long a sign-in lasts before the account must sign in again. One row
-- for the installation, set by an administrator; without it a session lasts
-- 30 minutes. A session keeps the end it got when it started, so a change
-- applies to sign-ins from then on. The end is absolute: working in BONFIRE
-- does not move it.
CREATE TABLE session_policy (
    scope text PRIMARY KEY DEFAULT 'installation' CHECK (scope='installation'),
    minutes integer NOT NULL CHECK (minutes IN (30,60,120,240,480,720)),
    changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON session_policy
 FOR EACH ROW EXECUTE FUNCTION capture_audit_change('scope');
