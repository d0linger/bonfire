-- Bank statements compared with a cashbook (January 2027).
--
-- A statement is compared line by line with the bookings. What was found is
-- kept beside them, so a closed year stays as it is: the booking a line stands
-- for, or why it needs none. A line is known by its mark, a digest of all the
-- bank says of it, in whichever statement it comes back, and in another kind of
-- file by its day and amount, less than nothing where money went out. A booking
-- stands for one line of an account. One that is deleted, or corrected in what
-- the bank says of it too, leaves its line open again.
CREATE TABLE bank_lines (
    event uuid NOT NULL REFERENCES event_records ON DELETE CASCADE,
    mark text NOT NULL CHECK (mark ~ '^line:[0-9a-f]{32}$'),
    account text NOT NULL,
    day date NOT NULL,
    amount bigint NOT NULL,
    booked_in uuid,
    entry text,
    reason text CHECK (reason IN ('accounts','cash','other','several')),
    recorded_by text NOT NULL REFERENCES users,
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (event, mark),
    -- Checked once a request's lines are all there: two of them may swap.
    CONSTRAINT bank_line_of_booking UNIQUE (booked_in, entry, account) DEFERRABLE INITIALLY IMMEDIATE,
    FOREIGN KEY (booked_in, entry) REFERENCES entries(event, id) ON DELETE CASCADE,
    CHECK ((booked_in IS NULL)=(entry IS NULL) AND (entry IS NULL)<>(reason IS NULL))
);
-- Whether a booking says of a line what the bank does: the amount, and the account
-- where both are of one cashbook and the line names one. An event has accounts of
-- its own, and a line settled before the cashbook kept any names none. Of the two
-- accounts a booking may name, money came in on the second.
CREATE FUNCTION booking_fits_line(booked_in uuid, booking jsonb, compared_in uuid, account text, amount bigint) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
    SELECT (booking->>'Amount')::bigint IS NOT DISTINCT FROM abs(amount)
        AND (account='' OR booked_in<>compared_in OR coalesce(booking->>'Account','')=''
            OR account=CASE WHEN amount>0 AND coalesce(booking->>'To','')<>'' THEN booking->>'To' ELSE booking->>'Account' END)
$$;
CREATE FUNCTION open_bank_line() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
    DELETE FROM bank_lines WHERE booked_in=NEW.event AND entry=NEW.id
        AND NOT booking_fits_line(NEW.event,NEW.data,event,account,amount);
    RETURN NULL;
END $$;
CREATE TRIGGER open_bank_line AFTER UPDATE ON entries FOR EACH ROW
 WHEN ((OLD.data->'Amount',OLD.data->'Account',OLD.data->'To') IS DISTINCT FROM (NEW.data->'Amount',NEW.data->'Account',NEW.data->'To'))
 EXECUTE FUNCTION open_bank_line();
-- The statements of which every line was settled, by their file's SHA-256, each
-- from the day of its first line in this cashbook's year to that of its last,
-- with the marks of the lines in between: one that is open again shows that way.
CREATE TABLE bank_statements (
    event uuid NOT NULL REFERENCES event_records ON DELETE CASCADE,
    account text NOT NULL,
    file text NOT NULL CHECK (file ~ '^[0-9a-f]{64}$'),
    since date NOT NULL,
    until date NOT NULL CHECK (until>=since),
    marks text[] NOT NULL CHECK (cardinality(marks) BETWEEN 1 AND 2000),
    recorded_by text NOT NULL REFERENCES users,
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (event, account, file)
);
CREATE TRIGGER hold_books BEFORE INSERT OR UPDATE OR DELETE ON bank_lines
 FOR EACH STATEMENT EXECUTE FUNCTION hold_books();
CREATE TRIGGER hold_books BEFORE INSERT OR UPDATE OR DELETE ON bank_statements
 FOR EACH STATEMENT EXECUTE FUNCTION hold_books();
