-- A receipt slip printed for the paper cashbook states the booking's journal
-- number at the time of printing. The number runs by date, so a booking
-- entered, moved or deleted later shifts it; the last print of each booking
-- tells which slips have to be printed again.
CREATE TABLE slip_prints (
    id uuid PRIMARY KEY,
    event uuid NOT NULL REFERENCES event_records(id),
    entry text NOT NULL,
    number integer NOT NULL CHECK (number > 0),
    revision bigint NOT NULL CHECK (revision > 0),
    printed_by text NOT NULL,
    printed_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (event, entry)
);
CREATE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON slip_prints
 FOR EACH ROW EXECUTE FUNCTION capture_audit_change('id');
