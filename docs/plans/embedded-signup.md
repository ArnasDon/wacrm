# Plan: Meta Embedded Signup for client onboarding

**Status (2026-12-04): steps 1–7 implemented.** Files:
`src/lib/whatsapp/connect-number.ts`, `src/lib/whatsapp/embedded-signup.ts`,
`src/lib/whatsapp/embedded-signup-client.ts`,
`src/app/api/whatsapp/embedded-signup/route.ts`,
`src/components/settings/whatsapp-embedded-signup.tsx`,
`supabase/migrations/061_whatsapp_embedded_signup.sql`. Not yet tested
against a live Meta app. Phase 2 below is not started.

Goal: a client admin clicks **Connect WhatsApp** in Settings → WhatsApp,
completes Meta's popup (log in, pick or create a business, WhatsApp
account and number), and the CRM finishes the connection by itself. No
copying of Phone Number IDs, WABA IDs or tokens.

Based on Meta's Embedded Signup **v4** docs (v2 and v3 are deprecated on
15 Oct 2026) and the existing manual connect code in
`src/app/api/whatsapp/config/route.ts`.

## How the flow works

```
Client admin (browser)                 CRM server                         Meta Graph API
──────────────────────                 ──────────                         ──────────────
1. Click "Connect WhatsApp"
   → FB.login(config_id, response_type=code)
2. Meta popup: business, WABA, number
3. Popup sends back:
   • message event WA_EMBEDDED_SIGNUP  { waba_id, phone_number_id, business_id, event }
   • login callback                    { code }   (valid 5 minutes)
4. POST /api/whatsapp/embedded-signup ─► 5. exchange code ───────────────► GET /oauth/access_token
   { code, waba_id, phone_number_id,                                       → business token
     business_id, event }               6. check the token really covers ► GET /debug_token
                                           this waba_id (anti-spoofing)
                                        7. verify number + WABA pairing ─► GET /{phone_id}, /{waba}/phone_numbers
                                        8. subscribe app to WABA ────────► POST /{waba}/subscribed_apps
                                        9. register number with a PIN ───► POST /{phone_id}/register
                                           the server generates           (skipped for WhatsApp Business
                                                                           app "coexistence" numbers)
                                       10. save whatsapp_config (encrypted)
◄────────────────────── 11. "Connected: +91 …"
```

From then on, messages arrive on the existing webhook
(`/api/whatsapp/webhook`) and are routed by `phone_number_id`, the same as
manually connected accounts. Nothing changes there.

## Meta-side setup (you, once)

1. Tech Provider (or Solution Partner) status on your Meta app. Solution
   Partners also need a line of credit and must share it with each client.
2. App Dashboard → **Facebook Login for Business → Settings → Client OAuth
   settings**: turn on Client OAuth login, Web OAuth login, Enforce HTTPS,
   Embedded Browser OAuth Login, Strict Mode, and Login with the JavaScript
   SDK. Add your HTTPS domains (production plus a fixed dev tunnel domain)
   to **Allowed domains** and **Valid OAuth redirect URIs**.
3. **Facebook Login for Business → Configurations → Create from template →
   "WhatsApp Embedded Signup"**. Note the **Configuration ID**.
   - Check the token expiry: the default template issues a 60-day token. A
     custom configuration with a non-expiring business token is preferred.
     Otherwise phase 2 must add token-expiry alerts and reconnection.
4. Webhooks: subscribe the app to `messages` (already used) and
   `account_update`.
5. Advanced access (App Review) for `whatsapp_business_management` and
   `whatsapp_business_messaging`, plus business verification.

## New environment variables

| Variable | Secret? | Purpose |
|---|---|---|
| `NEXT_PUBLIC_META_APP_ID` | no | `FB.init` in the browser. Must match `META_APP_ID`. |
| `NEXT_PUBLIC_META_ES_CONFIG_ID` | no | Embedded Signup configuration ID. The button is hidden when unset. |
| `META_APP_ID`, `META_APP_SECRET` | secret is | Already exist. Used for the code exchange (first secret in the list). |

## Code changes

### 1. Shared connect logic (refactor, no behavior change)
- New `src/lib/whatsapp/connect-number.ts` with
  `connectWhatsAppNumber({ accountId, userId, phoneNumberId, wabaId, accessToken, pin, verifyToken, method })`.
- Move into it the logic now inside `POST /api/whatsapp/config`: the
  ownership check (number claimed by another account), `verifyPhoneNumber`,
  WABA pairing, encryption, register, subscribe and the upsert.
- `POST /api/whatsapp/config` becomes a thin wrapper. Its existing tests
  must stay green, which proves the refactor changed nothing.

### 2. Meta API helpers (`src/lib/whatsapp/meta-api.ts`)
- `exchangeEmbeddedSignupCode({ code })`: `GET /oauth/access_token` with
  `client_id`, `client_secret` and `code`. Returns the business token.
- `inspectBusinessToken({ token })`: `GET /debug_token`. Returns the
  `granular_scopes` target ids. Used to refuse a `waba_id` the token was not
  granted. The browser reports the WABA id, so a tampered request could
  otherwise claim someone else's WABA.
- Check `META_API_VERSION` (`v21.0`) against Meta's version support
  calendar and bump it if needed. That is a separate change, with a full
  test run.

### 3. New route `POST /api/whatsapp/embedded-signup`
- `requireRole('admin')` plus the existing `whatsappAdmin` rate limit.
- Validates the body: numeric ids, `code` present, and
  `event ∈ {FINISH, FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING}`.
- Exchanges the code, checks scopes, generates a random 6-digit PIN with
  `crypto.randomInt`, then calls `connectWhatsAppNumber(method: 'embedded')`.
  Business-app coexistence numbers skip `/register`.
- Returns the same response shape as the manual route, so the UI reuses its
  success and error banners. Meta errors go through `explainMetaError` with
  new steps `exchange_code` and `token_scope`.

### 4. Migration `061_whatsapp_embedded_signup.sql`
- `whatsapp_config` gains:
  - `connection_method text not null default 'manual' check (connection_method in ('manual','embedded'))`
  - `business_id text`
  - `two_step_pin text` (encrypted; needed to re-register the number later)
  - `token_expires_at timestamptz` (from `debug_token`; null = never)
- Keep RLS as it is. Add `account_update` to nothing yet (see phase 2).

### 5. Settings UI
- New `src/components/settings/whatsapp-embedded-signup.tsx`:
  - Loads `https://connect.facebook.net/en_US/sdk.js` with `next/script`
    (`lazyOnload`), then calls `FB.init({ appId, version })`.
  - On click, calls `FB.login(cb, { config_id, response_type: 'code', override_default_response_type: true, extras: { setup: {} } })`.
  - Listens for `message` events whose origin ends with `facebook.com`.
    Waits until **both** the session info and the code have arrived (in
    either order) before posting, within the 5-minute code lifetime.
    Handles `CANCEL` (shows which step the user stopped at) and `ERROR`
    (shows the session id to quote to Meta support).
  - States: idle, popup open, finishing, connected or error.
- `whatsapp-config.tsx`: show the button first when the two
  `NEXT_PUBLIC_*` variables are set. The manual form moves under
  "Enter credentials manually" and stays as a fallback.
- Add the new UI text to `messages/en.json`, `ko.json`, `pt.json` and
  `es.json`.

### 6. Content Security Policy (`next.config.ts`)
- `script-src` add `https://connect.facebook.net`
- `frame-src` add `https://www.facebook.com https://*.facebook.com`
- `connect-src` add `https://*.facebook.com`
- (The CSP is currently report-only, but keep it accurate so it can be
  enforced later.)

### 7. Tests (vitest)
- `connect-number.test.ts`: ported from the existing route tests.
- `embedded-signup/route.test.ts`: code exchange success and failure, WABA
  not in the token's scopes (refused), number already claimed by another
  account (409), coexistence skips register, PIN stored encrypted.
- Component: either arrival order of code and session info, cancel, error,
  timeout.

## Phase 2 (after the first version works)
- Handle the `account_update` webhook: mark the account disconnected on
  `PARTNER_REMOVED`, and log `PARTNER_ADDED` as a fallback when the
  browser never posted back.
- Token expiry banner and "Reconnect" (only if tokens expire).
- Optional platform-admin view of every client's connection status.

## Testing locally
- Embedded Signup only works on an **HTTPS domain listed in the app**. Use
  a tunnel with a fixed hostname (ngrok static domain or a named Cloudflare
  tunnel), because quick-tunnel URLs change on every restart.
- Only people with a role on the app (admin, developer or tester) can run
  the flow before App Review.

## Rough effort
About 2–3 developer days for steps 1–7, plus Meta-side setup and App Review
time, which Meta controls.

## Decisions (2026-12-04)
1. **Tech Provider.** Follow the Tech Provider onboarding steps (exchange
   code, subscribe, register). No credit-line sharing.
2. **Production domain:** not yet given. The code reads it from
   configuration; it must be added to the Meta app's Allowed domains and
   Valid OAuth redirect URIs.
3. **Manual form stays as a fallback** under "Enter credentials manually"
   for admins.
4. **Non-expiring business tokens** through a custom Meta configuration.
   `token_expires_at` is still recorded from `debug_token`, but the 60-day
   expiry warnings and Reconnect button are out of scope.
