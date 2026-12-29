-- Checks of the cash (December 2026).
--
-- What each account of a general cashbook kept as a total held on a day, read
-- from the statement or counted. A check is kept as it was stated and never
-- changed. The page compares it with the bookings up to that day, so a booking
-- that was missing settles the difference once it is entered. cash_order tells
-- the bookings of the same day entered before the check from later ones.
CREATE TABLE balance_checks (
    id uuid NOT NULL,
    account uuid NOT NULL REFERENCES fire_accounts(id),
    event uuid NOT NULL REFERENCES event_records(id),
    counted_on date NOT NULL,
    amount bigint NOT NULL CHECK (amount BETWEEN 0 AND 999999999999),
    cash_order bigint NOT NULL,
    checked_by text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (id, account)
);
CREATE INDEX balance_checks_event ON balance_checks(event, counted_on DESC, cash_order DESC);
CREATE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON balance_checks
 FOR EACH ROW EXECUTE FUNCTION capture_audit_change('id','account');
