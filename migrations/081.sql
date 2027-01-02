-- What stands beside the bookings (January 2027).
--
-- An expense whose receipt is lost gets one of the brigade's own, which is
-- printed and signed; for another none is needed, as for bank charges. Either
-- is stated here with its reason, beside the booking: its revisions, its number
-- and a slip printed for it stay as they are. It goes with the booking into
-- another workspace and comes back with a deleted one; without its booking it is
-- shown nowhere.
CREATE TABLE own_receipts (
    event uuid NOT NULL REFERENCES event_records(id),
    entry text NOT NULL,
    proof text NOT NULL CHECK (proof IN ('own','none')),
    reason text NOT NULL CHECK (char_length(reason) BETWEEN 3 AND 200),
    recorded_by text NOT NULL REFERENCES users,
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (event, entry)
);
CREATE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON own_receipts
 FOR EACH ROW EXECUTE FUNCTION capture_audit_change('event','entry');
CREATE TRIGGER hold_books BEFORE INSERT OR UPDATE OR DELETE ON own_receipts
 FOR EACH STATEMENT EXECUTE FUNCTION hold_books();
-- An auditor reads the books of the years they were given, with the reports and
-- who changed what, and asks about single bookings. Every other account keeps
-- its role and sees what it saw before.
ALTER TABLE users DROP CONSTRAINT users_role_check,
    ADD CONSTRAINT users_role_check CHECK (role IN ('Admin','Write','Read','Audit'));
-- What an account that does not keep the books may open: the workspaces it was
-- given and, for an auditor with the cashbook of a year, every event of that
-- year, one created later too.
CREATE VIEW event_access AS
SELECT username,event FROM grants_event
UNION
SELECT g.username,e.id FROM grants_event g
 JOIN users u ON u.name=g.username AND u.role='Audit'
 JOIN event_records l ON l.id=g.event AND l.general_ledger
 JOIN event_records e ON e.fiscal_year=l.fiscal_year AND e.deleted_at IS NULL;
-- What an auditor asks about a booking and who keeps the books answers, in the
-- order it was sent. It changes nothing in the books, so a closed year takes it
-- and so does one whose figures are being checked. It goes with the booking as
-- its substitute receipt does.
CREATE TABLE booking_questions (
    id uuid PRIMARY KEY,
    event uuid NOT NULL REFERENCES event_records(id),
    entry text NOT NULL,
    place bigint GENERATED ALWAYS AS IDENTITY,
    answer boolean NOT NULL,
    body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 1000),
    sent_by text NOT NULL REFERENCES users,
    sent_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE UNIQUE INDEX booking_question_order ON booking_questions(event,entry,place);
CREATE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON booking_questions
 FOR EACH ROW EXECUTE FUNCTION capture_audit_change('event','entry');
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
-- The log names the kind of what is stated, an amount and a role, never a
-- reason, a purpose or a message.
CREATE OR REPLACE FUNCTION audit_safe_value(field text,v jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE
    t text;
BEGIN
    IF v IS NULL OR v='null' THEN RETURN NULL; END IF;
    IF field IN ('pieces','data.Pieces') AND jsonb_typeof(v)='object' THEN
        IF NOT EXISTS (SELECT FROM jsonb_each(v) e WHERE
            e.key NOT IN ('1','2','5','10','20','50','100','200','500','1000','2000','5000','10000','20000')
            OR jsonb_typeof(e.value)<>'number' OR e.value::text !~ '^[0-9]{1,12}$') THEN RETURN v; END IF;
    END IF;
    -- Do not stringify document blobs, nested objects or unconstrained text.
    IF jsonb_typeof(v) IN ('array','object') OR pg_column_size(v)>256 THEN RETURN '"***REDACTED***"'; END IF;
    t := v #>> '{}';
    IF field IN ('QuantityMilli','UnitCents','AllocationCents') AND jsonb_typeof(v)='number' AND t ~ '^[0-9]{1,12}$' THEN
        IF (field='QuantityMilli' AND t::bigint BETWEEN 1 AND 10000000) OR
            (field='UnitCents' AND t::bigint<=999999999) OR
            (field='AllocationCents' AND t::bigint BETWEEN 1 AND 999999999999) THEN RETURN v; END IF;
    END IF;
    IF field IN ('amount','actual','opening','float_cents','revision','version','base','seq','cash_order',
        'balance_order','source_revision','opening_source_revision','number','previous_number','direction',
        'account_revision','online_number_floor','digital_count','block','data.Amount','data.Number')
        AND jsonb_typeof(v)='number' AND t ~ '^-?[0-9]{1,19}$' THEN RETURN v; END IF;
    IF field IN ('active','closed','accounts','general_ledger','account_mode','sealed','online_actor',
        'donor_access','password_change_required','data.Retired') AND jsonb_typeof(v)='boolean' THEN RETURN v; END IF;
    IF field IN ('starts','ends','counted_on','data.Date','data.To','data.Fields.due') AND
        t ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN RETURN v; END IF;
    IF field IN ('at','recorded_at','local_time','created_at','reopened_at','deleted_at','started_at',
        'expires','completed_at','received_at','last_used_at','passkey_revision_at') AND
        t ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+(Z|[+-][0-9:]+)?$' THEN RETURN v; END IF;
    IF field IN ('id','event','source_event','fiscal_year','year','opening_source_year','device','actor',
        'account','wallet','request','report','request_id','previous','operation','destination_operation','went_with','returned',
        'public_id','local_id','entry_id','subject','receipt','target','period_id','period',
        'data.Bar','data.Wallet','data.Account','data.Contact','data.To') AND jsonb_typeof(v) IN ('string','number') THEN
        IF t='' THEN RETURN v; END IF;
        RETURN to_jsonb(public.audit_object_key('object',v));
    END IF;
    IF field='role' AND t IN ('Admin','Write','Read','Audit') THEN RETURN v; END IF;
    IF field='kind' AND t=ANY(string_to_array('bill income expense refund deposit deposit-return transfer outlay reimbursement card fee payout cashback donation sponsorship payment presale price contact bar wallet shift count plan supply skim return opening actual period template attachment attachment-file original dispatch organization handover import-source account paper reserve source-question donor-link',' ')) THEN RETURN v; END IF;
    IF (field='data.Fields.countScope' AND t IN ('all','wallet')) OR
       (field='data.Fields.countMode' AND t IN ('amount','pieces')) OR
       (field='data.Phase' AND t IN ('Anfang','Ende','Zwischenstand')) OR
       (field='data.Fields.lifecycle' AND t IN ('Archiviert','Wiederhergestellt')) OR
       (field='status' AND t IN ('Geprüft','Exportiert','Übermittelt','Bestätigt','Korrektur')) OR
       (field='incident_state' AND t IN ('','missing','incomplete','returning')) OR
       (field='report_group' AND t ~ '^[a-z]{3,12}$') OR
       (field='proof' AND t IN ('own','none')) OR
       (field='data.Method' AND t IN ('Bar','Bank','Überweisung','Karte','Cash','Card','Transfer')) OR
       (field='outcome' AND t IN ('Übernommen','Konflikt','Geklärt','Eintrag entfernt','Buchung storniert','Eintrag umgebucht')) THEN RETURN v; END IF;
    IF field IN ('data.Fields.saleQuantity','data.Fields.unitCents','data.Fields.suggestedFloatCents',
        'data.Fields.revision','data.PostingOrder','data.BalanceOrder') AND
        jsonb_typeof(v)='string' AND t ~ '^[0-9]{1,19}$' THEN RETURN v; END IF;
    RETURN '"***REDACTED***"';
END
$$;
