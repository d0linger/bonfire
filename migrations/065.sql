-- An allocation made by a handover to the cashbook is marked, so a later
-- recount corrects only the receipt the handover took and never another
-- cashbook receipt that merely funds the same count.
ALTER TABLE wallet_receipt_revisions ADD COLUMN handover boolean NOT NULL DEFAULT false;
