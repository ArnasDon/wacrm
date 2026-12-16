-- Install the role in its own migration so PostgreSQL commits the enum
-- value before the permission configuration references it.
ALTER TYPE public.account_role_enum ADD VALUE IF NOT EXISTS 'supervisor' AFTER 'admin';
