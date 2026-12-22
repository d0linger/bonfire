-- From this version on a backup's checksum covers every table of the database
-- (stateManifest). Archives of earlier versions name the tables they covered by
-- their version, so the wider checksum needs a version of its own.
COMMENT ON TABLE migrations IS 'Applied schema steps. From version 67 on the checksum of a backup covers every table.';
