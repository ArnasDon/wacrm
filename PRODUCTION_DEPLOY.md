# DaniConnect production deployment (recommended simple path)

**Do not purchase hosting, change DNS, or install on danithadigital.com without approval.**

## Recommended architecture

- **App:** one Node host (Vercel, Railway, or a single VPS with Node 20+)
- **DB/Auth:** current Supabase project (or a dedicated production project)
- **HTTPS:** required for Meta webhooks and secure cookies
- **Background CRM:** cron/worker hitting the existing outbox process endpoint with `AUTOMATION_CRON_SECRET`

## Environment (names only)

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY`
- `ENCRYPTION_KEY`
- `META_APP_SECRET`
- `AUTOMATION_CRON_SECRET`
- App URL / auth redirect URLs in Supabase Auth settings

Never commit `.env*` files.

## Deploy steps (when approved)

1. Create production env + secrets store.
2. Run pending Supabase migrations on the production DB.
3. Deploy app; confirm `/api/health`.
4. Set Supabase Auth redirect URLs to the production origin.
5. Configure Meta webhook to `https://HOST/api/webhooks/meta`.
6. Schedule CRM outbox processor (every 1–2 minutes).
7. Smoke-test sign-in, widget session, enquiry create, mock/real CRM, WhatsApp test number.
8. Only then prepare the Danitha production snippet (no localhost).

## Rollback

- Redeploy previous app release.
- Do not reverse migrations unless a dedicated down-migration exists and is approved.
- Rotate compromised secrets immediately (`ENCRYPTION_KEY`, Meta token, cron secret).

## Monitoring & backups

- Supabase automated backups + point-in-time if available on plan.
- Log alerts for webhook signature failures and CRM `dead` outbox rows.
- Keep demo/mock CRM routes disabled or auth-gated in production.
