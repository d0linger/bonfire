-- Who signed in to an account, and who tried to (January 2027).
--
-- Each person sees the last sign-ins of their own account with the kind of
-- device, and hears of attempts that were refused. The audit log leaves the
-- device out on purpose and is never shortened, so they have a table of their
-- own, which the server empties after 90 days.
CREATE TABLE sign_ins (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    -- No key on users: a refused attempt must not wait for who changes the account.
    username text NOT NULL,
    at timestamptz NOT NULL DEFAULT now(),
    -- Empty where nobody recorded it, as for those before this release.
    browser text NOT NULL DEFAULT '',
    -- What was wrong with an attempt; empty for a sign-in.
    refused text NOT NULL DEFAULT '' CHECK (refused IN ('','password','code','step','passkey')),
    -- The session it opened.
    session uuid,
    -- Whether the person knows of an attempt.
    seen boolean NOT NULL DEFAULT false
);
CREATE INDEX sign_ins_account ON sign_ins(username, at DESC);
CREATE INDEX sign_ins_age ON sign_ins(at);
CREATE INDEX sign_ins_told ON sign_ins(username, id) WHERE refused<>'' AND NOT seen;

-- The last 90 days from the log, which knows the time but not the device. It
-- is still there for a session that runs on: both were written at one moment.
INSERT INTO sign_ins(username,at,browser,refused,session,seen)
SELECT u.name,a.at,coalesce(s.browser,''),
    CASE WHEN a.action='Anmeldung erfolgreich' THEN '' WHEN a.subject='Passkey' THEN 'passkey' WHEN a.subject='Zweiter Faktor' THEN 'code' ELSE 'password' END,
    s.public_id,true
FROM audit a JOIN users u ON audit_actor_id(u.name)=a.username
LEFT JOIN LATERAL (SELECT browser,public_id FROM sessions WHERE username=u.name AND started_at=a.at AND a.action='Anmeldung erfolgreich' LIMIT 1) s ON true
WHERE a.action IN ('Anmeldung erfolgreich','Anmeldung abgewiesen') AND a.entity_type IS NULL AND a.at>now()-interval '90 days' AND u.active
ORDER BY a.at,a.id;

-- A new password settles what was tried with the old one, whoever sets it.
CREATE FUNCTION settle_refused_sign_ins() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    UPDATE public.sign_ins SET seen=true WHERE username=NEW.name AND refused<>'' AND NOT seen;
    RETURN NEW;
END $$;
CREATE TRIGGER settle_refused_sign_ins AFTER UPDATE OF password ON users
    FOR EACH ROW WHEN (OLD.password IS DISTINCT FROM NEW.password)
    EXECUTE FUNCTION settle_refused_sign_ins();
