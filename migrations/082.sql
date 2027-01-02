-- What the brigade keeps beside its books whatever the year, shown with the
-- cashbook of the fiscal year that runs (January 2027).
--
-- Money given for one purpose only, such as a donation for a piece of equipment.
-- It is part of the balance; the overview does not count it as free. It changes
-- no booking and stays on the list from year to year until somebody takes it
-- off.
CREATE TABLE earmarked_funds (
    id uuid PRIMARY KEY,
    purpose text NOT NULL CHECK (char_length(purpose) BETWEEN 3 AND 120),
    amount bigint NOT NULL CHECK (amount BETWEEN 1 AND 999999999999),
    revision bigint NOT NULL DEFAULT 1,
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON earmarked_funds
 FOR EACH ROW EXECUTE FUNCTION capture_audit_change('id');
CREATE TRIGGER hold_books BEFORE INSERT OR UPDATE OR DELETE ON earmarked_funds
 FOR EACH STATEMENT EXECUTE FUNCTION hold_books();
-- What whoever keeps the books has to do by a day, once or every year. One that
-- was ticked off stays for a while, in case it was a mistake, and keeps the day
-- it was due by then; a yearly one is due the year after.
CREATE TABLE own_tasks (
    id uuid PRIMARY KEY,
    task text NOT NULL CHECK (char_length(task) BETWEEN 3 AND 200),
    due date NOT NULL,
    yearly boolean NOT NULL,
    done_on date,
    done_due date,
    revision bigint NOT NULL DEFAULT 1,
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CHECK ((done_on IS NULL)=(done_due IS NULL))
);
-- What was taken off one of the two lists does not come back with a request
-- sent once more: the log tells by its ID that it was there. It also tells after
-- how many changes the tasks were read, and so which of two readings is newer.
CREATE INDEX audit_listed ON audit(subject)
 WHERE action IN ('Aufgabe eingetragen','Aufgabe geändert','Aufgabe erledigt','Aufgabe wieder offen','Aufgabe gelöscht',
  'Zweckgebundenes Geld eingetragen');
