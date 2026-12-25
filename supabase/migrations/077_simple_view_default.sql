-- Make the simple view the starting view for all accounts.
-- This one-time rollout also resets existing full selections. Admins may
-- switch back to full in Settings after the migration.
UPDATE accounts SET interface_mode = 'simple' WHERE interface_mode = 'full';
ALTER TABLE accounts ALTER COLUMN interface_mode SET DEFAULT 'simple';
