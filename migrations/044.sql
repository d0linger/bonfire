-- Second-factor failures are counted per account across challenges, Basic
-- requests and source addresses. The limiter pool commits the counter apart
-- from the refused sign-in, so a rollback does not erase it. From the tenth
-- failure on, every failure locks the factor, starting at one minute and
-- doubling every five failures up to one hour. The count starts over only
-- after a full day without failures; a slow, steady guesser keeps the count
-- and stays at the one-hour lock.
CREATE TABLE otp_failures (
    identity bytea PRIMARY KEY,
    failures integer NOT NULL CHECK (failures > 0),
    locked_until timestamptz,
    updated_at timestamptz NOT NULL
);

CREATE FUNCTION otp_attempt_allowed(k bytea) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $$
    SELECT NOT EXISTS (SELECT FROM public.otp_failures WHERE identity=k AND locked_until>clock_timestamp())
$$;

-- Returns the end of a lock that this failure started, otherwise NULL. The
-- lock and its audit receipt commit together with the failure count.
CREATE FUNCTION record_otp_failure(k bytea, account text) RETURNS timestamptz
LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE
    n integer;
    until timestamptz;
BEGIN
    INSERT INTO public.otp_failures AS f(identity,failures,updated_at) VALUES (k,1,clock_timestamp())
    ON CONFLICT (identity) DO UPDATE SET
        failures=CASE WHEN f.updated_at<clock_timestamp()-interval '1 day' THEN 1 ELSE f.failures+1 END,
        updated_at=clock_timestamp()
    RETURNING failures INTO n;
    IF n < 10 THEN
        RETURN NULL;
    END IF;
    -- Cap the exponent first: a large count must not overflow the interval
    -- and roll back the failure it records.
    until := clock_timestamp()+least(interval '1 hour', interval '1 minute'*power(2,least((n-10)/5,6)));
    UPDATE public.otp_failures SET locked_until=until WHERE identity=k;
    INSERT INTO public.audit(username,action,subject)
        VALUES (account,'Zweiter Faktor vorübergehend gesperrt',account);
    RETURN until;
END
$$;

CREATE FUNCTION clear_otp_failures(k bytea) RETURNS void
LANGUAGE sql SET search_path=pg_catalog,public,pg_temp AS $$
    DELETE FROM public.otp_failures WHERE identity=k
$$;

DO $$
BEGIN
    IF EXISTS (SELECT FROM pg_roles WHERE rolname='bonfire_runtime') THEN
        GRANT SELECT,INSERT,UPDATE,DELETE ON otp_failures TO bonfire_runtime;
    END IF;
END
$$;
