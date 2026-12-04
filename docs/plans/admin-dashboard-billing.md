# Admin dashboard, plans and wallet

Status (2026-12-04): built, unit-tested, not yet tried against a live
database. Needs migration `064_billing_and_admin_stats.sql`.

## What the platform admin gets (`/admin`)

- **Dashboard** — clients, new sign-ups (vs previous 30 days), WhatsApp
  connected, active / expiring / expired plans, suspended; revenue, top-ups
  and wallet balances per currency; sign-ups and message volume per day
  (7 / 30 / 90 days).
- **Clients** — list with plan and wallet; each client has a page with
  owner, team, WhatsApp, usage, plan, wallet top-up / deduction, currency,
  auto-renew, wallet history, suspend / reinstate.
- **Plans** — create and edit plans; switch a plan off instead of deleting.

## Decisions

| Question | Decision |
|---|---|
| What the wallet pays for | Both: the plan's subscription price at each renewal, and every template message |
| Currency | Per client: INR or USD, set by the admin. Plans carry prices in both. No conversion; the currency can only change while the balance is zero |
| Which messages are charged | Template messages only (broadcasts, template sends from the inbox / API, automations), priced per Meta category (marketing, utility, authentication). Session replies inside the 24-hour window are free, like Meta's own billing |
| Low balance | The template send is refused with a clear error; a failed send is refunded |
| Plan expiry | Auto-suspend. A daily job (`GET /api/billing/cron`, same `x-cron-secret` as the automation cron) renews from the wallet; if it can't (balance short, auto-renew off, plan switched off) the plan expires and the account is suspended. Renewing the plan reinstates it. Manual suspensions are never lifted automatically |
| Clients with no plan | Not metered and not blocked: nothing changes until a plan is assigned |
| Billing outages | Fail open: if the billing lookup errors, the message is sent uncharged and logged |

## Not done yet

- No payment gateway: top-ups are entered by hand (bank transfer, UPI, …).
- No invoices / tax (GST) documents.
- Self-service sign-up still creates an unmetered account; assign a plan to
  start billing it.
