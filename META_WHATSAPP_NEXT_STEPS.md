# Meta WhatsApp Cloud API — next owner steps

**Status:** pending owner actions (no number migration / no app publish without approval)  
**Stack:** existing WACRM Meta Cloud API only (not WATI/AiSensy/Interakt)

## Step 1 — Meta App (you do this)

1. Open [Meta Developers](https://developers.facebook.com/) → your app (or create **Business** type).
2. Add product **WhatsApp**.
3. Copy:
   - **App ID**
   - **App Secret** (Settings → Basic)
4. Put App Secret into local/production `META_APP_SECRET` (never commit).

## Step 2 — WhatsApp test number

1. WhatsApp → API Setup.
2. Note **Phone number ID** and **WhatsApp Business Account ID**.
3. Generate a temporary **access token** (or System User token for longer life).
4. Add a recipient test number you control.

## Step 3 — Configure in DaniConnect

1. Sign in as Danitha owner.
2. Open **Settings → WhatsApp / Meta** (existing WACRM Meta config UI).
3. Paste Phone Number ID, WABA ID, access token.
4. Set webhook verify token (choose a long random string; store with the account).

## Step 4 — Webhook HTTPS callback

Required callback (this codebase):

`https://YOUR_PUBLIC_HTTPS_HOST/api/whatsapp/webhook`

Subscribe the WhatsApp product webhook to at least: **messages** (includes inbound + delivery status payloads Meta sends to this app).

Local tip: temporary Cloudflare/ngrok tunnel to localhost:3000 only while testing — not for customer production.

App env (project root `.env.local`, never chat):

- `META_APP_SECRET` = App Secret from Meta → Settings → Basic  
- Optional: `META_APP_ID` = App ID (same screen)

Account UI (after secret is set): Settings → WhatsApp — Phone Number ID, WABA ID, access token, verify token.

## Step 5 — Verify with me

After Step 1–4 values are in place (without pasting secrets into chat), tell me:

- App ID (non-secret)
- Phone Number ID
- Whether webhook shows as verified
- Test recipient last 4 digits

I will then run genuine inbound/outbound/status/claim tests and stop before any live business-number migration.
