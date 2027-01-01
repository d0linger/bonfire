-- Whose sign-in needs a second step after the password: the choice of each
-- account, required for administrators, for everyone who books, or for the
-- accounts an administrator chose. The server holds the same list (secondSteps).
ALTER TABLE session_policy ADD COLUMN second_step text NOT NULL DEFAULT 'voluntary'
    CHECK (second_step IN ('voluntary','admins','writers','chosen'));
-- The last day an account that needs one and has none signs in with its password
-- alone. It is set at the first sign-in that asks for one, and empty again once
-- it is set up. factor_chosen marks the accounts of the rule 'chosen'.
ALTER TABLE users ADD COLUMN factor_due date, ADD COLUMN factor_chosen boolean NOT NULL DEFAULT false;
