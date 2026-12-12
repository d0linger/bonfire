-- The template archive trigger runs with its owner's rights. Like every other
-- such function it now names pg_temp last, so no session-local object can
-- take the place of a catalog or public one in its search path.
ALTER FUNCTION save_template_release() SET search_path=pg_catalog,public,pg_temp;
