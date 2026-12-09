-- A closing may carry a note of whoever closes, such as what was agreed with
-- the auditors. The closing report prints the note of the last closing.
ALTER TABLE event_closures ADD COLUMN note text
  CHECK (note IS NULL OR (char_length(note) BETWEEN 1 AND 500 AND note = btrim(note)));
