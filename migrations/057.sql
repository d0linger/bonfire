-- The sign-in screen shows a picture behind the card, one for the light and
-- one for the dark theme. An administrator picks a built-in drawing, no
-- picture, or a picture of their own. Without a row the built-in line drawing
-- is shown. The sign-in screen is public, so is the picture.
--
-- An uploaded picture is stored once by its SHA-256 digest. The choice is
-- audited like every other change, and like every column outside the audit's
-- allow list its values are masked in the change record. The journal entry
-- "Anmeldebild geändert" names theme, choice and the full digest of a picture
-- of one's own; the picture itself stays out of the audit journal.
CREATE TABLE sign_in_picture_files (
    digest bytea PRIMARY KEY CHECK (octet_length(digest)=32),
    mime text NOT NULL CHECK (mime IN ('image/webp','image/jpeg','image/png')),
    picture bytea NOT NULL CHECK (octet_length(picture) BETWEEN 1 AND 1572864),
    CHECK (sha256(picture)=digest)
);
CREATE TABLE sign_in_pictures (
    theme text PRIMARY KEY CHECK (theme IN ('light','dark')),
    choice text NOT NULL CHECK (choice IN ('none','linie','flaechig','upload')),
    digest bytea REFERENCES sign_in_picture_files,
    changed_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((choice='upload') = (digest IS NOT NULL))
);
CREATE TRIGGER audit_change AFTER INSERT OR UPDATE OR DELETE ON sign_in_pictures
 FOR EACH ROW EXECUTE FUNCTION capture_audit_change('theme');
