-- A corrected opening count keeps its place among the day's movements: it says
-- better what was there before them. Taking a new place, it left every movement
-- entered between the count and its correction out of the takings. A corrected
-- closing or interim count is a new look at the cash and still takes a new one.
CREATE OR REPLACE FUNCTION order_cash_recount() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.kind='count' AND NEW.revision<>OLD.revision AND NEW.data->>'Phase' IS DISTINCT FROM 'Anfang' THEN
        NEW.cash_order=nextval('cash_posting_order');
    END IF;
    RETURN NEW;
END $$;
