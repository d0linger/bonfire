-- Receipts asked for by a link (January 2027).
--
-- Whoever keeps the books can send someone without an account a link, and that
-- person photographs the receipt of a booking. Nobody is asked before an
-- administrator allows it.
ALTER TABLE session_policy ADD COLUMN receipt_links boolean NOT NULL DEFAULT false;
-- A booking has one request at a time. What comes waits under the request's ID
-- among the waiting receipts. Of the link's secret only the digest is kept.
CREATE TABLE receipt_requests (
    id uuid PRIMARY KEY,
    event uuid NOT NULL,
    entry text NOT NULL,
    token bytea NOT NULL UNIQUE CHECK (octet_length(token)=32),
    asked_by text NOT NULL REFERENCES users,
    asked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    -- The last day a receipt can be sent.
    until date NOT NULL,
    UNIQUE (event, entry),
    FOREIGN KEY (event, entry) REFERENCES entries(event, id) ON DELETE CASCADE
);
