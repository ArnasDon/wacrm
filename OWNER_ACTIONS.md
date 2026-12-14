# Unavoidable owner actions (Section 2 baseline)

Paste values **directly into** `.env.local` in the project root. Do **not** paste secrets into chat.

## 1. Supabase service-role key (required for server routes)

1. Open: [Supabase Dashboard → Project Settings → API](https://supabase.com/dashboard/project/gnswonieyxnqksfgeuut/settings/api)
2. Confirm project ref is `gnswonieyxnqksfgeuut`
3. Copy **service_role** (secret) key
4. In `.env.local`, replace:

   `SUPABASE_SERVICE_ROLE_KEY=REPLACE_WITH_SERVICE_ROLE_KEY`

5. Restart `npm run dev`

Without this, signup/login UI may load, but webhook, automations, and several API routes will fail.

## 2. Auth URL configuration (required for email links)

In [Authentication → URL Configuration](https://supabase.com/dashboard/project/gnswonieyxnqksfgeuut/auth/url-configuration):

- **Site URL:** `http://localhost:3000` (for local baseline)
- **Redirect URLs:** add `http://localhost:3000/**`

Optional for frictionless local testing: Authentication → Providers → Email → disable “Confirm email”.

## 3. Meta WhatsApp (optional for UI baseline; required for live messaging)

Follow Document 2 / [wacrm WhatsApp setup](https://wacrm.tech/docs) when ready:

- `META_APP_SECRET` — Meta App → Settings → Basic → App Secret (replace the local placeholder in `.env.local`)
- Optional: `META_APP_ID` for image-header templates
- Connect phone number inside the app Settings after deploy/public HTTPS for webhooks

Live inbound/outbound WhatsApp is **blocked** until real Meta credentials and a public HTTPS webhook are configured.

## 4. AI provider keys (optional)

Not required for baseline. Per-account keys go in Settings → AI Assistant inside the app (encrypted with `ENCRYPTION_KEY`).

## Do not change casually

- `ENCRYPTION_KEY` — already generated. Rotating it without re-encrypting stored tokens breaks WhatsApp/AI secrets.
