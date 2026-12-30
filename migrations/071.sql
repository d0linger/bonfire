-- Receipts waiting for their booking (December 2026).
--
-- A receipt photographed on the way is kept here until someone books it. It
-- belongs to no workspace: which one it goes to is decided by its booking. The
-- booking takes the file over as its supporting document, and the receipt
-- leaves this table in the same transaction.
CREATE TABLE waiting_receipts (
    id uuid PRIMARY KEY,
    name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 255),
    size integer NOT NULL CHECK (size BETWEEN 1 AND 4194304),
    digest bytea NOT NULL CHECK (octet_length(digest)=32),
    note text NOT NULL DEFAULT '' CHECK (char_length(note)<=200),
    taken_by text NOT NULL REFERENCES users,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON waiting_receipts
 FOR EACH ROW EXECUTE FUNCTION capture_audit_change('id');
-- The file and the small picture of it stay out of the change log.
CREATE TABLE waiting_receipt_files (
    receipt uuid PRIMARY KEY REFERENCES waiting_receipts ON DELETE CASCADE,
    file bytea NOT NULL,
    preview bytea
);
