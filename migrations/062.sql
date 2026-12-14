-- Round-two additions (December 2026).
--
-- A Read account can end on a date, for example the auditors' access for
-- their check of a year. The backup worker deactivates it the day after and
-- ends its sessions; the audit log records both.
ALTER TABLE users ADD COLUMN access_until date;
