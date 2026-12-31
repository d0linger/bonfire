-- Whose sign-in needs a second step after the password: the choice of each
-- account, required for administrators, or for everyone who books. The server
-- holds the same list (secondSteps).
ALTER TABLE session_policy ADD COLUMN second_step text NOT NULL DEFAULT 'voluntary'
    CHECK (second_step IN ('voluntary','admins','writers'));
-- The last day an account that needs one and has none signs in with its password
-- alone. It is set at the first sign-in that asks for one, and empty again once
-- it is set up.
ALTER TABLE users ADD COLUMN factor_due date;
