-- Which news of BONFIRE an account has marked as read (December 2026).
--
-- The page lists what changed until the account confirms it. An account that
-- exists now has seen nothing yet; one created later gets its row when it first
-- signs in, as nothing is new to it. A reading mark is no change to the books,
-- so the change journal leaves it out.
CREATE TABLE news_seen (
    username text PRIMARY KEY REFERENCES users,
    edition integer NOT NULL CHECK (edition BETWEEN 0 AND 100000)
);
INSERT INTO news_seen(username,edition) SELECT name,0 FROM users WHERE deleted_at IS NULL;
