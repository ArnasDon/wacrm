# Printings Hub CRM — Phase 1 deployment

This fork is a standalone WhatsApp CRM for Printings Hub. Original WACRM is MIT-licensed; retain LICENSE and attribution. The proposed production URL is https://crm.printingshub.com (not provisioned yet).

## Implemented defaults
- Printings Hub CRM name in navigation, login/signup text and page titles.
- Temporary PH wordmark and favicon; replace with approved artwork if supplied.
- Amber accent; dark/light preferences remain user-selectable.
- INR fallback and new-account/deal database defaults. Existing currency values are never converted.
- Existing inbox, account access, automations, contacts, pipeline and APIs are unchanged.

## Deploy a clean instance
1. Review the Phase 1 PR and run CI before merging. Requires Node.js >=22.12; install with npm ci, then npm run lint, npm run typecheck, npm test, npm run build.
2. Create a dedicated Supabase project. Follow https://wacrm.tech/docs/supabase-setup and apply ALL repository migrations in order using the Supabase CLI (supabase link, supabase db push) or documented equivalent. For an already populated project, back up first and apply only unapplied migrations. Confirm migration 070 runs. Do not import production contacts until authorization and consent are verified.
3. Copy .env.example to .env.local locally. Configure NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY, ENCRYPTION_KEY (generate using the command in .env.example), META_APP_SECRET, NEXT_PUBLIC_SITE_URL and NEXT_PUBLIC_APP_LOCALE=en. Set actual secrets only in local ignored files and hosting secret settings; never commit them. Meta credentials are required for the webhook; use a test Meta app until ready for real messaging.
4. Run npm run dev, then open http://localhost:3000. Check signup, login, sidebar, favicon, currency and theme. Configure Supabase Auth redirect URLs for local development and the exact production HTTPS domain per docs/auth-emails.md.
5. Use an existing Node-compatible hosting plan or create one after review. Import this fork in a host supporting Node 22, select the reviewed branch for staging, and supply environment variables securely. Follow https://wacrm.tech/docs/deployment-hostinger if using Hostinger. Configure HTTPS and the custom domain only after the staging build passes.
6. Set up the first owner account and verify team invitation/roles. Set the default currency to INR if using an existing account; don't relabel existing USD amounts as rupees. After owner setup, assess disabling open signups in Supabase while preserving the desired team-invite workflow.
7. Before connecting a real number, verify backup/restore, authorization between accounts, private media access, webhook HMAC validation and test messaging. Follow https://wacrm.tech/docs/whatsapp-setup. Use approved templates and record opt-in; avoid unsolicited messages. Never use production dry-run settings as evidence of delivery.
8. If using scheduled automations, configure a secure AUTOMATION_CRON_SECRET and a trusted scheduler for the documented automation cron endpoint. Check the exact route and authentication before scheduling.

## Phase 2 configuration after staging
Suggested pipeline: New Enquiry → Quotation Sent → Follow-up → Confirmed (Won), with Lost as a separate outcome. Suggested contact tags: Retail, Corporate, Repeat Customer, Flex & Banner, Vinyl & Branding, Signage, Cards & Stationery, Wedding & Events. Do not import real customer records into a public repository.

## Deferred work
Order tracking, invoice balances, payment reminders and production-role customization are future features, not implemented in Phase 1. No existing admin system integration is assumed. Hosting, DNS, Supabase and Meta account configuration require separate access. No live messages should be sent until test-number validation and approval.
