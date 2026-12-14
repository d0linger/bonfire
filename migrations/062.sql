-- Round-two additions (December 2026).
--
-- A Read account can end on a date, for example the auditors' access for
-- their check of a year. The app disables it the day after and ends its
-- sessions; the audit log records both.
ALTER TABLE users ADD COLUMN access_until date;

-- The general cashbook's plan for a fiscal year: planned income and expenses
-- per category, in cents, as {"Income":{...},"Expenses":{...}}. Each save
-- raises the revision, so two people cannot overwrite each other unseen.
ALTER TABLE fiscal_years
    ADD COLUMN budget jsonb NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN budget_revision integer NOT NULL DEFAULT 0;
