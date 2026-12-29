# Running on Floo

[Floo](https://getfloo.com) runs production web apps built with an
agent: hosting, Postgres, auth, scheduled jobs and storage, managed
through its MCP server and API. This guide deploys wacrm on Floo
using the same multi-stage `Dockerfile` as [docs/docker.md](./docker.md)
(Next.js standalone output, runs as a non-root user, listens on
port 3000).

Supabase stays external, exactly as in the Docker guide: point the
app at your hosted (or self-hosted) Supabase project via env vars.
wacrm relies on Supabase Auth, Storage and RLS, so Floo hosts the
app container here; it does not replace that Supabase project.

## Prerequisites

- A fork of this repo (see the README quick start).
- A Supabase project with the migrations under `supabase/` applied.
- Your WhatsApp Cloud API / Meta credentials (see
  `.env.local.example`).
- A Floo account and API key. Connect your agent to the Floo MCP
  server (`https://api.getfloo.com/mcp`, Streamable HTTP, with
  `Authorization: Bearer $FLOO_KEY` using your Floo API key as the
  `FLOO_KEY` env var), or manage the app through the Floo API.
  Setup details: https://getfloo.com/docs/guides/mcp

## Quick start

1. Ask your agent (connected to Floo as above) to create an app
   from your fork and deploy it from the repo's `Dockerfile`, with
   the container port set to `3000`.
2. Set the environment variables below in Floo before the first
   deploy (Floo stores server-only values as secrets; do not commit
   a real `.env.local`).
3. Deploy. Floo builds the image and serves the app on its URL.
   Point `NEXT_PUBLIC_SITE_URL` (and, if you use it,
   `ALLOWED_INVITE_HOSTS`) at that URL or your custom domain, then
   redeploy so the new value is baked in (see the next section).
4. In Meta for Developers, set the WhatsApp webhook URL to
   `https://<your-floo-url>/api/whatsapp/webhook` on this deployment,
   the same webhook path used by every other hosting option.

## Environment variables

Copy the names from `.env.local.example`; only the values move to
Floo.

### Build-time variables

`NEXT_PUBLIC_*` variables are **inlined into the client bundle at
build time**, as Docker build args in the Docker guide. Set them in
Floo before building, and redeploy after changing any of them:

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- `NEXT_PUBLIC_SITE_URL` (the public Floo URL or your custom domain)
- `NEXT_PUBLIC_APP_LOCALE` (`en | ko | pt | es`)

### Runtime variables (secrets)

Everything else is read at **runtime** and is never baked into the
image, so it can be changed with just a redeploy or restart:

- `SUPABASE_SERVICE_ROLE_KEY`
- `ENCRYPTION_KEY`
- `META_APP_SECRET` (a comma-separated list still works, see
  [docs/multi-waba.md](./multi-waba.md))
- `META_APP_ID` (optional, for image-header message templates)
- `AUTOMATION_CRON_SECRET` (optional, see Scheduled jobs below)
- `ALLOWED_INVITE_HOSTS` (optional)
- The optional AI tuning variables from `.env.local.example`
  (`AI_REQUEST_TIMEOUT_MS`, `AI_CONTEXT_MESSAGE_LIMIT`,
  `AI_PROVIDER_ALLOWED_PRIVATE_HOSTS`)

## Scheduled jobs

Nothing inside the container is scheduled. If you use automation
Wait steps or flows, use a Floo scheduled job to call
`GET /api/automations/cron` and `GET /api/flows/cron` on this
deployment, sending the shared secret in the `x-cron-secret` header
(`AUTOMATION_CRON_SECRET`, see `.env.local.example`). Both return
503 until that variable is set.

## Notes

- Database migrations under `supabase/` are **not** run by the
  deploy, as in the Docker guide: apply them with the Supabase CLI
  as described in the README.
- Received attachments are copied into the `chat-media` Supabase
  Storage bucket, because Meta deletes media roughly 30 days after
  it arrives. See the storage note in [docs/docker.md](./docker.md).
- Check the deployment in Floo's logs if the first build fails;
  the usual cause is a missing build-time `NEXT_PUBLIC_*` variable.
