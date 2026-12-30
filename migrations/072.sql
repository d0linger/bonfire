-- Cash audits (December 2026).
--
-- What the brigade's cash auditors stated about a general cashbook, and the
-- books as they were: each booking up to a day with its revision and its
-- receipts. The words can be corrected; the books and their fingerprint stay
-- as recorded, so that a later change shows and a printed protocol can be told
-- to belong to them. By the state of all the entries, as the page showed it, a
-- request that is sent once more is told from one for other books.
CREATE TABLE cash_audits (
    id uuid PRIMARY KEY,
    event uuid NOT NULL REFERENCES event_records(id),
    revision bigint NOT NULL DEFAULT 1,
    audited_on date NOT NULL,
    until date NOT NULL,
    auditors text[] NOT NULL CHECK (cardinality(auditors) BETWEEN 1 AND 2),
    place text NOT NULL,
    result text NOT NULL CHECK (result IN ('recommended','remarks','withheld')),
    note text NOT NULL,
    compared integer NOT NULL,
    asked integer NOT NULL,
    settled integer NOT NULL,
    bookings integer NOT NULL CHECK (bookings>0),
    income bigint NOT NULL,
    spent bigint NOT NULL,
    opening bigint,
    books jsonb NOT NULL,
    fingerprint bytea NOT NULL CHECK (octet_length(fingerprint)=32),
    state text NOT NULL,
    recorded_by text NOT NULL REFERENCES users,
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CHECK (until<=audited_on),
    CHECK (compared BETWEEN 0 AND bookings),
    CHECK (settled BETWEEN 0 AND asked)
);
CREATE INDEX cash_audits_event ON cash_audits(event, audited_on DESC, recorded_at DESC);
CREATE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON cash_audits
 FOR EACH ROW EXECUTE FUNCTION capture_audit_change('id');
-- A waiting receipt or a cash audit that is gone does not come back with a
-- request sent once more: the change log tells by its ID that it was here.
CREATE INDEX audit_once_here ON audit(subject) WHERE entity_type IN ('waiting_receipts','cash_audits');
