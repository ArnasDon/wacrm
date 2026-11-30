# HANDOFF — Phase 3: External Identity
`Status: complete`
## Files created:
- none
## Files modified:
- src/app/api/account/invitations/route.ts — fallback https://wacrm.tech → https://crm.example.com aligning with NEXT_PUBLIC_SITE_URL example; added comment to set NEXT_PUBLIC_SITE_URL
- supabase/config.toml — project_id "wacrm" → "workspace" with branded-deploy comment (CLI identifier only)
- .env.local.example — clarified NEXT_PUBLIC_SITE_URL as branded canonical host, added ALLOWED_DEV_ORIGINS example block
## New DB objects (if any):
- none
## Decisions / assumptions made:
- Fallback domain set to https://crm.example.com (the .env.local.example placeholder) not a secret; operators set NEXT_PUBLIC_SITE_URL to their org host so fallback is never hit. Derivation still prefers explicit env > X-Forwarded-Host > Host.
- supabase/config.toml change is non-runtime (CLI project identifier); actual Supabase URL is NEXT_PUBLIC_SUPABASE_URL at build/run.
- Deferred per-account favicon via src/app/icon.tsx cookie+service-role fetch — adds edge latency on every page (icon is requested on every load) for modest branding gain; leave static violet ImageResponse as in Phase 1 until org explicitly requests it after seeing tradeoff.
Deviations from spec (if any) and why:
- No org-specific production values committed — env/supabase dashboard values remain deploy-time config; example placeholders used to avoid committing secrets.
## Verification results:
- typecheck: pass
- test: pass (833 tests)
- build: pass
- manual checks performed: invite link deep-link flow still works (request Host-derived and explicit NEXT_PUBLIC_SITE_URL paths); no next.config.ts CSP/cache touched; icon.tsx unchanged static.
## State the next phase needs to know:
- External identity is now example-branded (crm.example.com / workspace project_id); real deploy sets NEXT_PUBLIC_SITE_URL, ALLOWED_DEV_ORIGINS, and supabase project_id to org values. Invite fallback is crm.example.com. Favicon remains static.
## Open questions for the org (if any):
- Supabase Auth site URL, email templates, and sender identity are INSTANCE-WIDE (Supabase dashboard) not per-account — do you expect per-tenant email sender/domain? If yes, requires separate Supabase project or custom SMTP per tenant — not per-account branding column.