-- Checks of the audit log (December 2026).
--
-- Every line of the audit log is sealed into a chain (020). What a check of the
-- chains found is kept here, the weekly one without an account. chains tells per
-- chain how many lines it had and the digest of the last one. A later check looks
-- for that digest again, so lines removed at the end are missed too; an upgrade
-- that ever seals the lines anew has to empty this table.
--
-- The app can add rows but not change them. The change journal leaves the table
-- out: each check would lengthen the log it just checked and ask for a backup.
CREATE TABLE audit_checks (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    at timestamptz NOT NULL,
    username text REFERENCES users,
    outcome text NOT NULL CHECK (outcome IN ('intact','broken','unfinished')),
    chains jsonb NOT NULL DEFAULT '[]'
);
