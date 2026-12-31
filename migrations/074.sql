-- Checks of the books (January 2027).
--
-- book_figures is one note of what every book adds up to, written by the app a
-- moment after the last change: by which release and program, and where the audit
-- log ended then. The next check calculates the same figures again and compares,
-- unless something was entered since. An upgrade that writes to the log itself
-- moves the mark along (moveBookMark), as nobody entered that.
--
-- book_checks keeps what came of each check: kind 'update' where another program
-- calculated for the first time, 'night' otherwise, with an account where an
-- administrator asked for it. program tells one calculation from another, also in
-- builds without a release name. comparison says whether there was a note to
-- compare with: 'first' had none, 'entered' found something entered since. holds
-- is set where a difference was not there before; decided_at once an administrator
-- accepted the figures. The reason stays with the audit log.
--
-- The change journal leaves both tables out, as it does audit_checks (070): each
-- night would lengthen the log and ask for a backup.
CREATE TABLE book_figures (
    scope boolean PRIMARY KEY DEFAULT true CHECK (scope),
    at timestamptz NOT NULL,
    release text NOT NULL,
    program text NOT NULL,
    chains jsonb NOT NULL,
    figures jsonb NOT NULL
);
CREATE TABLE book_checks (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    kind text NOT NULL CHECK (kind IN ('update','night')),
    at timestamptz NOT NULL,
    username text REFERENCES users,
    release text NOT NULL,
    program text NOT NULL,
    outcome text NOT NULL CHECK (outcome IN ('same','different')),
    comparison text NOT NULL CHECK (comparison IN ('compared','first','entered')),
    figures jsonb NOT NULL DEFAULT '{}',
    differences jsonb NOT NULL DEFAULT '[]',
    holds boolean NOT NULL DEFAULT false CHECK (NOT holds OR outcome='different'),
    decided_at timestamptz CHECK (decided_at IS NULL OR outcome='different'),
    decided_by text REFERENCES users,
    CHECK ((decided_at IS NULL)=(decided_by IS NULL))
);

-- The last check, where it keeps the books read-only: it found a difference that
-- nobody has decided on. One that finds the figures as they were lets go again.
CREATE FUNCTION books_held() RETURNS bigint
LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
    SELECT c.id FROM (SELECT id,holds,decided_at FROM book_checks ORDER BY id DESC LIMIT 1) c
    WHERE c.holds AND c.decided_at IS NULL
$$;

-- It holds what the app does, also through a function that runs as the owner. The
-- owner itself still migrates, restores and erases. Signing in, the accounts, the
-- settings and the log go on. A table the app may write to needs this trigger or
-- a reason in TestHeldBooksCoverEveryTable.
CREATE FUNCTION hold_books() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
    IF session_user='bonfire_runtime' AND books_held() IS NOT NULL THEN
        RAISE EXCEPTION 'The books can only be read until a difference is settled.' USING ERRCODE='BF001';
    END IF;
    RETURN NULL;
END $$;
DO $$
DECLARE
    held text;
BEGIN
    FOREACH held IN ARRAY ARRAY['event_records','fiscal_years','entries','operations','journal_history','originals','directory',
        'price_history','event_closures','period_closures','entry_removals','balance_checks','cash_audits','slip_prints',
        'donation_reports','donation_report_steps','donation_refs','donation_transmissions','contact_merges','contact_merge_links',
        'fire_accounts','fire_account_links','fire_year_counts','wallet_catalog','event_catalog_wallets','wallet_batch_receipts',
        'wallet_receipt_revisions','event_booking_revisions','event_result_revisions','waiting_receipts','waiting_receipt_files'] LOOP
        EXECUTE format('CREATE TRIGGER hold_books BEFORE INSERT OR UPDATE OR DELETE ON %I
            FOR EACH STATEMENT EXECUTE FUNCTION hold_books()', held);
    END LOOP;
END $$;
