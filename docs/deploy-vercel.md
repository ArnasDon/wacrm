# Deploying to Vercel on www.dealsbazar.in

This guide puts the CRM on Vercel and makes **www.dealsbazar.in** serve it,
replacing whatever site is on that domain now. Plan for about 30 minutes.
Do the steps in order.

## 0. Before you start

- Apply every migration up to **067_rate_limits.sql** to your Supabase
  project (SQL Editor → paste the file → Run). The deployed app uses the
  same Supabase project as your local copy unless you create a new one.
- Push the code to GitHub. Vercel deploys from a Git branch.

## 1. Create the Vercel project

1. Go to vercel.com → **Add New… → Project** → import the GitHub repository.
2. Framework preset: **Next.js** (detected automatically). Leave the build
   command and output settings as they are.
3. Open **Environment Variables** before the first deploy and add the
   variables below for **Production** (and Preview, if you want preview
   deploys to work).

| Variable | Value |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | same as in `.env.local` |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | same as in `.env.local` |
| `SUPABASE_SERVICE_ROLE_KEY` | same as in `.env.local` (secret) |
| `ENCRYPTION_KEY` | same as in `.env.local`. **Must not change**: stored WhatsApp tokens are encrypted with it |
| `META_APP_SECRET` | from Meta App Dashboard → App settings → Basic |
| `META_APP_ID` | your Meta app id |
| `NEXT_PUBLIC_META_APP_ID` | your Meta app id (for Embedded Signup) |
| `NEXT_PUBLIC_META_ES_CONFIG_ID` | your Embedded Signup configuration id |
| `NEXT_PUBLIC_META_GRAPH_VERSION` | only if you set it locally |
| `NEXT_PUBLIC_SITE_URL` | `https://www.dealsbazar.in` |
| `NEXT_PUBLIC_APP_LOCALE` | `en` (or your default language) |
| `AUTOMATION_CRON_SECRET` | a long random string (see below) |
| `CRON_SECRET` | the **same** value as `AUTOMATION_CRON_SECRET` |
| `PAYMENTS_DUMMY` | `true` until real Razorpay keys exist. **Anyone can then activate a plan without paying**: the checkout shows a test dialog |
| `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` | later, from Razorpay Dashboard → API Keys. When both are set, real payments switch on and `PAYMENTS_DUMMY` is ignored |
| `BILLING_NOTIFY_TEMPLATE` | name of an approved WhatsApp template for renewal reminders (see below). Without it no reminders are sent |
| `BILLING_NOTIFY_TEMPLATE_LANG` | that template's language code, e.g. `en` (default) or `en_US` |

With neither Razorpay keys nor `PAYMENTS_DUMMY`, paid checkouts are refused
(100% codes still work).

**Renewal reminder template.** Reminders and grace notices go out over
WhatsApp from the number connected to the platform admin's own workspace.
In WhatsApp Manager create a **Utility** template, for example
`billing_reminder`, with four body variables:

> Hi {{1}}, your {{2}} plan renews on {{3}}. If your wallet has enough
> balance it will be debited automatically; otherwise pay or manage your
> subscription here: {{4}}

The app fills {{1}} business name, {{2}} plan, {{3}} date, {{4}} the link to
Settings → Billing. After Meta approves it, set `BILLING_NOTIFY_TEMPLATE` to
its name.

Do **not** add `WHATSAPP_TEMPLATES_DRY_RUN` in production: with it set,
template messages are not really sent. Do not set `RATE_LIMIT_STORE=memory`
on Vercel either: rate limits are counted in Supabase (migration 067) so
they hold across every function instance.

**Variable types.** Mark `NEXT_PUBLIC_*` variables as **Config**: they are
public by design and the browser needs them. Mark everything else
(service-role key, encryption key, Meta app secret, cron secrets, Razorpay
secret) as **Secret**.

**Function region.** Project → **Settings → Functions → Function Region**:
pick the region closest to your Supabase project (Supabase → Project
Settings → General shows it; for `ap-south-1` choose Mumbai, `bom1`).
Every page and API call talks to the database, so a distant region adds
latency to all of them.

**Check the configuration.** After each deploy, open the project's
**Logs** and filter for `[config]`. Each new instance lists missing or
risky settings there (for example a missing variable, or dummy payments
still on).

To make a random secret, run this in PowerShell and paste the output:

```powershell
-join ((48..57)+(65..90)+(97..122) | Get-Random -Count 40 | ForEach-Object {[char]$_})
```

4. Click **Deploy**. When it finishes, open the `*.vercel.app` address it
   gives you and check that the login page loads.

## 2. Move www.dealsbazar.in to the new project

The domain is attached to your current Vercel project. A domain can only
belong to one project, so:

1. Old project → **Settings → Domains** → remove `www.dealsbazar.in` (and
   `dealsbazar.in` if listed).
2. New project → **Settings → Domains** → add `www.dealsbazar.in`, and add
   `dealsbazar.in` set to redirect to `www.dealsbazar.in`.
3. DNS doesn't change if it already points at Vercel. Vercel shows a green
   check and issues the HTTPS certificate within a few minutes.

The old site goes offline the moment you remove the domain, so do steps 1
and 2 back to back.

## 3. Supabase: allow the new address

Supabase Dashboard → **Authentication → URL Configuration**:

- **Site URL**: `https://www.dealsbazar.in`
- **Redirect URLs**: add `https://www.dealsbazar.in/**`
  (keep `http://localhost:3000/**` for local work)

Without this, sign-up confirmation and password-reset emails link to the
wrong place.

## 4. Meta: point WhatsApp at the new address

Meta App Dashboard:

- **WhatsApp → Configuration → Webhook**: Callback URL
  `https://www.dealsbazar.in/api/whatsapp/webhook`, with the same verify
  token you use now. Click **Verify and save**, and make sure `messages`
  is subscribed.
- **App settings → Basic**: add `www.dealsbazar.in` to **App domains**.
- **Facebook Login for Business → Settings**: add
  `https://www.dealsbazar.in/` to **Allowed domains for the JavaScript SDK**
  (needed for Embedded Signup).

## 5. Scheduled jobs (cron)

The app has three jobs. Each is a URL that must be called on a schedule
with the secret from step 1.

| Job | URL | How often |
|---|---|---|
| Plan renewals, grace and expiry | `/api/billing/cron` | once a day (hourly recommended) |
| Automations (delays, scheduled steps) | `/api/automations/cron` | every minute |
| Flows (timeouts, waits) | `/api/flows/cron` | every minute |

**Billing** is already scheduled: `vercel.json` makes Vercel call
`/api/billing/cron` every day at 02:30 UTC (08:00 IST), sending
`CRON_SECRET` automatically. You can see the runs under the project's
**Settings → Cron Jobs**. Grace periods are counted in days, so a daily run
can end one up to a day late. For exact timing, also add an hourly
cron-job.org job for `https://www.dealsbazar.in/api/billing/cron` with the
same `x-cron-secret` header. Running it more often is safe: each renewal,
reminder and grace step happens only once.

**Automations and flows** need to run every minute. Vercel's free Hobby plan
only allows daily cron jobs, so use one of these:

- **Free: cron-job.org.** Create a free account and add two jobs:
  - URL `https://www.dealsbazar.in/api/automations/cron`, schedule every
    minute, request method GET, and under **Advanced → Headers** add
    `x-cron-secret` with your `AUTOMATION_CRON_SECRET` value.
  - The same for `https://www.dealsbazar.in/api/flows/cron`.

  Use **Test run** on each: it should answer 200. A 401 means the secret
  doesn't match; a 503 means the variable isn't set in Vercel.
- **Vercel Pro.** Add the two jobs to `vercel.json` and redeploy:

  ```json
  { "path": "/api/automations/cron", "schedule": "* * * * *" },
  { "path": "/api/flows/cron", "schedule": "* * * * *" }
  ```

If you skip this, automations with delays and flows that wait will not
continue; everything else works.

To check a job by hand:

```powershell
curl.exe -H "x-cron-secret: YOUR_SECRET" https://www.dealsbazar.in/api/billing/cron
```

It answers with counts such as `renewed`, `grace_started` and `expired`.

**Uptime monitor.** Point UptimeRobot, Better Stack or a cron-job.org job
(every 5 minutes, alert on failure) at
`https://www.dealsbazar.in/api/health`. It answers 200 with
`{"ok":true,...}` when the app can reach the database and 503 when it
can't. It needs no secret and shows nothing else.

## 6. Check it works

1. Open https://www.dealsbazar.in and sign in as the platform admin: you
   land on `/admin`.
2. **Admin → Plans**: create a plan with a price for at least one period.
   **Admin → Promo codes**: create `TEST100` at 100% for new sign-ups.
3. In a private window, sign up as a new client. The plan picker appears
   before the dashboard. Pick a plan and period, enter a WhatsApp number,
   apply `TEST100` and activate. The plan shows as active, and the admin's
   client page shows it.
4. With `PAYMENTS_DUMMY=true`, sign up another client without a code:
   **Pay** opens a test dialog. **Pay (test)** activates the plan;
   **Fail** leaves it unpaid.
5. Connect WhatsApp on a test client and send yourself a message to confirm
   the webhook.

## Redeploying

Every push to the branch the project is connected to deploys again. A new
migration still has to be applied in Supabase by hand, before or right
after the push.
