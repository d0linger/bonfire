-- What a waiting receipt says of itself (December 2026).
--
-- A photo taken without a network arrives later than it was taken, perhaps on
-- another day. taken_at is then the time the device names; created_at stays
-- the time the receipt got here. Without a word of the device both are one.
--
-- printed_at and amount are what the square code of a till receipt says, as
-- the device read it: the moment on the till's clock and the sum in cents.
-- Both only suggest what its booking starts from, and either can be missing.
ALTER TABLE waiting_receipts
    ADD COLUMN taken_at timestamptz CHECK (taken_at <= created_at),
    ADD COLUMN printed_at timestamp,
    ADD COLUMN amount bigint CHECK (amount BETWEEN 1 AND 999999999999);
