-- The organization profile is the installation's: the one saved last in any
-- workspace counts. This index finds each workspace's last accepted change of
-- its profile without reading all of its operations.
CREATE INDEX organization_changes ON operations(event,recorded_at)
 WHERE target='organization' AND kind='organization' AND outcome='Übernommen';
