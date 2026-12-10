-- A fiscal year entered by mistake is deleted while it holds nothing. The year
-- goes; its general cashbook stays as a deleted workspace record without a
-- year, so the audit trail keeps naming it.
ALTER TABLE event_records DROP CONSTRAINT event_records_check;
ALTER TABLE event_records ADD CONSTRAINT event_records_check
    CHECK (deleted_at IS NULL OR NOT general_ledger OR fiscal_year IS NULL);
