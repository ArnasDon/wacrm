-- Printings Hub: use INR for new accounts and deals.
-- Existing currencies and stored values are deliberately preserved.
ALTER TABLE public.accounts ALTER COLUMN default_currency SET DEFAULT 'INR';
ALTER TABLE public.deals ALTER COLUMN currency SET DEFAULT 'INR';
