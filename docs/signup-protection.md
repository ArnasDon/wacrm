# Sign-up protection

Two optional controls for a public-facing deployment. Both are **off by
default**: a fresh install behaves exactly as before.

| Control | Turn it on with | What it does |
|---|---|---|
| Sign-up kill switch | `SIGNUP_ENABLED=false` + the Supabase setting below | Nobody can create an account except through a valid invite link |
| Cloudflare Turnstile | `NEXT_PUBLIC_TURNSTILE_SITE_KEY` + the secret in Supabase | A bot check on sign-up, sign-in, password reset and the Settings password change |

## Closing sign-ups

wacrm creates accounts with Supabase Auth, straight from the browser. The
app can hide its sign-up form, but the Supabase API itself (reachable with
the public anon key) keeps accepting sign-ups until Supabase is told
otherwise. Closing sign-ups therefore takes **both** steps:

1. **In wacrm:** set `SIGNUP_ENABLED=false` in `.env.local` and restart.
   It is read at runtime, so no rebuild is needed. `/signup` then shows a
   "Sign-ups are closed" page. Accepted values for "closed" are `false`,
   `0`, `no` and `off`; anything else, or leaving it unset, means open.
2. **In Supabase:** turn sign-ups off.
   - Hosted (supabase.com): Dashboard → **Authentication → Sign In /
     Providers** → turn off **Allow new users to sign up**.
   - Self-hosted Supabase (Docker): `DISABLE_SIGNUP=true` in the `.env`
     next to `docker-compose.yml` (older setups: `GOTRUE_DISABLE_SIGNUP`),
     then restart the auth container.
   - Supabase CLI: `enable_signup = false` under `[auth]` in `config.toml`.

Keep the two in step. With only step 1, sign-ups are hidden but still
possible through the API. With only step 2, the form is shown but every
sign-up fails with a Supabase error.

### Invitations keep working

Team invite links (`/join/<token>`) still let new people in when sign-ups
are closed:

1. The invitee opens `/signup?invite=<token>`. The server checks the token
   (not used, not expired) before showing the form; an invalid or missing
   token shows the "closed" page.
2. The form posts to `POST /api/auth/invited-signup`. That route only
   exists while `SIGNUP_ENABLED=false`. It re-checks the invite token,
   rate-limits by IP and by invite, and creates the user through the
   Supabase admin API (which is not affected by the "Allow new users to
   sign up" setting) with the email **unconfirmed**.
3. The browser then asks Supabase to send the normal confirmation email.
   The link returns to `/auth/callback` and on to `/join/<token>`, where
   the invitee accepts the invitation as before.

The invite is not used up until it is accepted on `/join/<token>`, so the
same single-use, expiring token rules apply. Creating the user requires
`SUPABASE_SERVICE_ROLE_KEY`, which every install already has.

## Cloudflare Turnstile

wacrm uses **Supabase Auth's built-in CAPTCHA support**. The browser gets
a Turnstile token and passes it to Supabase with each auth call; Supabase
verifies it with Cloudflare. The Turnstile secret key lives only in
Supabase, never in wacrm, and the check also covers anyone calling the
Supabase Auth API directly, not just the wacrm forms.

1. In the Cloudflare dashboard → **Turnstile**, add a widget for your
   domain (and `localhost` if you test locally). Note the **site key**
   and **secret key**.
2. Give the secret key to Supabase:
   - Hosted: Dashboard → **Authentication → Attack Protection** → enable
     **CAPTCHA protection**, provider **Turnstile by Cloudflare**, paste
     the secret key.
   - Self-hosted Supabase: `GOTRUE_SECURITY_CAPTCHA_ENABLED=true`,
     `GOTRUE_SECURITY_CAPTCHA_PROVIDER=turnstile` and
     `GOTRUE_SECURITY_CAPTCHA_SECRET=<secret key>` on the auth service.
   - Supabase CLI: `[auth.captcha]` with `enabled = true`,
     `provider = "turnstile"` and `secret = "env(TURNSTILE_SECRET_KEY)"`.
3. Give the site key to wacrm: `NEXT_PUBLIC_TURNSTILE_SITE_KEY=<site key>`
   in `.env.local`. It is inlined at build time, so rebuild
   (`npm run build`, or `docker compose --env-file .env.local up --build -d`).

**Set both, or neither.** If Supabase has CAPTCHA protection on but wacrm
has no site key, every sign-in fails with "captcha protection: request
disallowed". If wacrm has a site key but Supabase has CAPTCHA off, the
widget shows and its token is ignored.

Where the widget appears:

| Page | Supabase call it protects |
|---|---|
| `/signup` | sign-up (or the confirmation email, for invited sign-ups) |
| `/login` | password sign-in |
| `/forgot-password` | password-reset email |
| Settings → Profile → Password | the current-password check before a change |

The Turnstile script (`challenges.cloudflare.com`) loads only on those
forms and only when the site key is set. When it is set at build time,
`https://challenges.cloudflare.com` is also added to `script-src` and
`frame-src` of the app's Content-Security-Policy.

### Why not verify the token in wacrm?

Sign-in, sign-up and reset go from the browser straight to Supabase, so a
check inside wacrm could be skipped by calling Supabase directly. Supabase's
own check cannot. It also keeps the Turnstile secret out of the app.

## Related

- [Auth emails](./auth-emails.md): the Redirect URLs Supabase must allow
  so the confirmation link (including the invited sign-up one) returns to
  your domain.
- Sign-in, sign-up and reset are also rate-limited by Supabase Auth
  (Dashboard → Authentication → Rate Limits).
