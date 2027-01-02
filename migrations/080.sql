-- What became of each booking (January 2027).
--
-- A booking's details list who entered it and every correction since. They are
-- read from the operations by the entry they were for, which had no index.
CREATE INDEX operation_targets ON operations(event, target);
