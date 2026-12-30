-- When a waiting receipt was photographed (December 2026).
--
-- A photo taken without a network arrives later than it was taken, perhaps on
-- another day. taken_at is then the time the device names; created_at stays
-- the time the receipt got here. Without a word of the device both are one.
ALTER TABLE waiting_receipts
    ADD COLUMN taken_at timestamptz CHECK (taken_at <= created_at);
