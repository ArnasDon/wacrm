-- Default new accounts to Kenyan shillings. Existing account choices and
-- saved deal currencies remain unchanged.
ALTER TABLE accounts ALTER COLUMN default_currency SET DEFAULT 'KES';
