-- A booking of the general cashbook can be assigned to an event of the same
-- fiscal year. The event's result then includes it, while the booking stays
-- in the cashbook with its amount, so the cashbook's result and every account
-- balance stay as they are. A booking belongs to at most one event. Every
-- change is a new revision; the latest one counts, and one without an event
-- ends the assignment. Its reason is a decision explanation, kept only in
-- the protected store with the audit row that names the request. An
-- assignment is no booking: closing a year or an event leaves it changeable,
-- by an administrator once the fiscal year is closed.
CREATE TABLE event_booking_revisions (
    request uuid NOT NULL,
    entry text NOT NULL,
    digest bytea NOT NULL CHECK (octet_length(digest)=32),
    ledger uuid NOT NULL REFERENCES event_records,
    event uuid REFERENCES event_records,
    source_revision bigint NOT NULL CHECK (source_revision>0),
    revision bigint NOT NULL CHECK (revision>0),
    actor uuid NOT NULL REFERENCES devices,
    recorded_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (request, entry),
    UNIQUE (ledger, entry, revision),
    CHECK (event IS DISTINCT FROM ledger)
);
CREATE INDEX event_booking_event ON event_booking_revisions(event);
CREATE VIEW event_bookings WITH (security_invoker=true) AS
 SELECT * FROM (SELECT DISTINCT ON (ledger,entry) * FROM event_booking_revisions
   ORDER BY ledger,entry,revision DESC) latest
 WHERE event IS NOT NULL;
CREATE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON event_booking_revisions
 FOR EACH ROW EXECUTE FUNCTION capture_audit_change('request','entry');
