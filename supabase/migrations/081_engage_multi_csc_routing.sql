-- Engage provider routing: one WhatsApp phone number belongs to exactly one JANSEVA account.
-- Service-role only; customer payloads never get to choose their own account mapping.
create table if not exists public.engage_account_mappings (
  id uuid primary key default gen_random_uuid(),
  provider_org_id text not null,
  phone_number_id text not null,
  account_id uuid not null references public.accounts(id) on delete cascade,
  owner_user_id uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint engage_account_mappings_phone_unique unique (phone_number_id),
  constraint engage_account_mappings_org_phone_unique unique (provider_org_id, phone_number_id),
  constraint engage_account_mappings_provider_org_nonempty check (length(trim(provider_org_id)) > 0),
  constraint engage_account_mappings_phone_nonempty check (length(trim(phone_number_id)) > 0)
);
alter table public.engage_account_mappings enable row level security;
revoke all on public.engage_account_mappings from anon, authenticated;
grant all on public.engage_account_mappings to service_role;
create index if not exists engage_account_mappings_account_idx
  on public.engage_account_mappings(account_id);
