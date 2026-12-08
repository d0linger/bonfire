-- The result of an event as its settlement sheet states it, for an event whose
-- bookings are not in BONFIRE, such as one an earlier cashier settled on paper.
-- It is the event's one result: it is recorded only for a closed event without
-- a closing record, without bookings of its own and without cashbook bookings
-- assigned to it, and such an event takes no assignment while it has one.
-- Income and expenses are stored; the result is their difference. Every change
-- is a new revision, the latest counts, and one without amounts removes the
-- result. Its reason is a decision explanation, kept only in the protected
-- store with the audit row that names the request.
CREATE TABLE event_result_revisions (
    request uuid PRIMARY KEY,
    digest bytea NOT NULL CHECK (octet_length(digest)=32),
    event uuid NOT NULL REFERENCES event_records,
    receipts bigint CHECK (receipts BETWEEN 0 AND 100000000000),
    costs bigint CHECK (costs BETWEEN 0 AND 100000000000),
    source text NOT NULL CHECK (char_length(source)<=200),
    revision bigint NOT NULL CHECK (revision>0),
    actor uuid NOT NULL REFERENCES devices,
    recorded_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (event, revision),
    CHECK ((receipts IS NULL) = (costs IS NULL)),
    CHECK ((receipts IS NULL) = (source=''))
);
CREATE VIEW event_documented_results WITH (security_invoker=true) AS
 SELECT * FROM (SELECT DISTINCT ON (event) * FROM event_result_revisions
   ORDER BY event,revision DESC) latest
 WHERE receipts IS NOT NULL;
CREATE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON event_result_revisions
 FOR EACH ROW EXECUTE FUNCTION capture_audit_change('request');
