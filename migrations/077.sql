-- Bank statements compared with a cashbook (January 2027).
--
-- A statement is compared line by line with the bookings. What was found is
-- kept beside them, so a closed year stays as it is: the booking a line stands
-- for, or why it needs none. A line is known by its mark, the bank's own
-- reference or a digest of it, in whichever statement it comes back. A booking
-- stands for one line of an account; one that is deleted leaves it open again.
CREATE TABLE bank_lines (
    event uuid NOT NULL REFERENCES event_records ON DELETE CASCADE,
    mark text NOT NULL CHECK (mark ~ '^(ref|line):.' AND char_length(mark)<=505),
    account text NOT NULL,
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
-- The statements of which every line is settled, by their file's SHA-256, each
-- from the day of its first line in this cashbook's year to that of its last.
CREATE TABLE bank_statements (
    event uuid NOT NULL REFERENCES event_records ON DELETE CASCADE,
    account text NOT NULL,
    file text NOT NULL CHECK (file ~ '^[0-9a-f]{64}$'),
    since date NOT NULL,
    until date NOT NULL CHECK (until>=since),
    lines integer NOT NULL CHECK (lines BETWEEN 1 AND 2000),
    recorded_by text NOT NULL REFERENCES users,
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (event, account, file)
);
CREATE TRIGGER hold_books BEFORE INSERT OR UPDATE OR DELETE ON bank_lines
 FOR EACH STATEMENT EXECUTE FUNCTION hold_books();
CREATE TRIGGER hold_books BEFORE INSERT OR UPDATE OR DELETE ON bank_statements
 FOR EACH STATEMENT EXECUTE FUNCTION hold_books();
