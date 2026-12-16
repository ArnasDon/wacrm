# wacrm — open-source WhatsApp CRM

> Free, MIT-licensed, self-hosted CRM for WhatsApp® — shared inbox,
> contacts, sales pipelines, broadcasts, and no-code automations on the
> official WhatsApp Business API. Fork it, brand it, host it.

**Website and docs: [fabulacrm.tech](https://fabulacrm.tech?utm_source=github&utm_medium=readme)** (formerly wacrm.tech) ·
[Docs](https://fabulacrm.tech/docs?utm_source=github&utm_medium=readme) ·
[Compare with Kommo, Trengo, Chatwoot and others](https://fabulacrm.tech/alternatives?utm_source=github&utm_medium=readme) ·
[Guides](https://fabulacrm.tech/blog?utm_source=github&utm_medium=readme)

<p align="center">
  <a href="https://www.hostinger.com/web-apps-hosting?REFERRALCODE=WACRMHOST">
    <img src="./.github/assets/hostinger-deploy.png" alt="Ship your Node.js app in one click — Deploy to Hostinger" width="900">
  </a>
</p>

[![License: MIT](https://img.shields.io/badge/License-MIT-violet.svg)](./LICENSE)
[![CI](https://github.com/ArnasDon/wacrm/actions/workflows/ci.yml/badge.svg)](https://github.com/ArnasDon/wacrm/actions/workflows/ci.yml)
[![Next.js 16](https://img.shields.io/badge/Next.js-16-black?logo=nextdotjs)](https://nextjs.org)
[![Supabase](https://img.shields.io/badge/Supabase-Postgres%20%2B%20Auth-3ecf8e?logo=supabase)](https://supabase.com)
[![Stars](https://img.shields.io/github/stars/ArnasDon/wacrm?style=social)](https://github.com/ArnasDon/wacrm/stargazers)
[![Deploy on Hostinger](https://img.shields.io/badge/Deploy_on-Hostinger-673DE6?logo=hostinger&logoColor=white)](https://www.hostinger.com/web-apps-hosting?REFERRALCODE=WACRMHOST)

This repo is the product — clone or fork it to run your own CRM. The
website, self-host docs and comparison guides are at
[fabulacrm.tech](https://fabulacrm.tech?utm_source=github&utm_medium=readme)
(Fabula CRM, formerly wacrm.tech).

> **Not to be confused with** the WACRM Chrome extension, the WACRM
> Shopify app or wacrm.net. Those are separate products with a similar
> name; this project is the open-source one at fabulacrm.tech.

## How wacrm compares

| | wacrm | Hosted WhatsApp CRMs (Kommo, Trengo, respond.io, WATI) |
|---|---|---|
| Licence | MIT, free | Proprietary subscription |
| Where your data lives | Your own Supabase project | The vendor's cloud |
| Per-seat fees | None | Usually per seat or per plan tier |
| WhatsApp connection | Official Business API (Cloud API) | Official Business API |
| Public API | Included | Often limited to higher plans |

Detailed, sourced head-to-heads, including where each competitor is
the better pick: [wacrm vs Kommo](https://fabulacrm.tech/blog/wacrm-vs-kommo?utm_source=github&utm_medium=readme) ·
[vs Trengo](https://fabulacrm.tech/blog/wacrm-vs-trengo?utm_source=github&utm_medium=readme) ·
[vs Chatwoot](https://fabulacrm.tech/blog/wacrm-vs-chatwoot?utm_source=github&utm_medium=readme) ·
[vs respond.io](https://fabulacrm.tech/blog/wacrm-vs-respond-io?utm_source=github&utm_medium=readme) ·
[vs WATI](https://fabulacrm.tech/blog/wacrm-vs-wati?utm_source=github&utm_medium=readme) ·
[vs Interakt](https://fabulacrm.tech/blog/wacrm-vs-interakt?utm_source=github&utm_medium=readme) ·
[best open-source WhatsApp CRMs](https://fabulacrm.tech/blog/best-open-source-whatsapp-crm?utm_source=github&utm_medium=readme)

## What you get out of the box

- **Shared inbox** on the official WhatsApp Business API — multiple
  agents working one number, per-conversation assignment, status, and
  notes.
- **Contacts + tags + custom fields**, CSV/XLSX import with separate country-code columns, downloadable XLSX sample, deduplication.
- **Sales pipelines** (Kanban) with deals linked to conversations.
- **Broadcasts** with Meta-approved templates, delivery + read
  tracking, per-recipient variable substitution.
- **No-code automations** — triggers on inbound messages, new
  contacts, keywords, or schedule; conditional branches, waits,
  tags, webhooks. Visual builder.
- **AI reply assistant** — bring your own OpenAI, Anthropic, OpenRouter, Azure, or Bedrock key
  (stored encrypted; no per-seat AI fee, your data stays yours).
  One-click AI-drafted replies in the inbox, plus an optional
  auto-reply bot with a per-conversation cap and clean human handoff.
  Add a **knowledge base** (FAQs, policies, product docs) and it
  answers from your own content — hybrid retrieval (Postgres full-text,
  or semantic pgvector when an embeddings key is set).
- **Real-time dashboard** — response times, daily volume, pipeline
  value, cross-module activity feed.
- **Team accounts** — invite teammates by link, role-based access
  (owner / admin / agent / viewer), ownership transfer. Every install
  is account-scoped, so one shared inbox can be staffed by a whole
  team. Solo use stays single-user with zero setup.
- **Account management** — email, password, avatar, global sign-out.
- **Public REST API** (`/api/v1`) with scoped, revocable API keys —
  build your own automations on top of your CRM. See
  [docs/public-api.md](./docs/public-api.md).
- **MCP server** — drive your CRM from Claude, Cursor, and other AI
  assistants over the [Model Context Protocol](https://modelcontextprotocol.io).
  Read-only by default, opt-in writes. See [docs/mcp.md](./docs/mcp.md)
  (server in [`mcp-server/`](./mcp-server)).

## Why fork this?

This is a **template**, not a product. Forking means you get:

- **Full ownership** — your code, your Supabase project, your domain,
  your data. No SaaS lock-in, no seat pricing, no trust dance.
- **Full customisation** — add the fields your team needs, remove the
  modules you don't, redesign anything. The stack is boring on
  purpose (Next.js + Supabase + Tailwind) so the learning curve is
  short.
- **Zero ops to start** — [Hostinger](https://www.hostinger.com/web-apps-hosting?REFERRALCODE=WACRMHOST)
  Managed Node.js deploys a fork in a few clicks. No Docker, no
  Kubernetes, no infra team needed.
  ([See below ↓](#-deploy-on-hostinger-recommended))
- **Real security primitives** — token encryption (AES-256-GCM), RLS
  on every table, HMAC-verified webhooks, CSP, rate limiting, CI
  typecheck/build on every PR.

Not a framework. Not an SDK. A concrete, working CRM you can stand up
in an afternoon and make yours.

## Quick start

```bash
# Fork on GitHub first: https://github.com/ArnasDon/wacrm → Fork
git clone https://github.com/<your-username>/wacrm.git
cd wacrm
npm install
cp .env.example .env.local   # fill in Supabase + Meta creds
npm run dev
```

Open <http://localhost:3000>. You'll be redirected to `/login` (or
`/dashboard` if already signed in).

The UI ships in English, Korean, Brazilian Portuguese and Spanish — set
`NEXT_PUBLIC_APP_LOCALE` to `en`, `ko`, `pt` or `es` in `.env.local`
(catalogues live in `messages/`).

Prefer containers? See [docs/docker.md](./docs/docker.md) for the
Dockerfile + Docker Compose setup.

## 🚀 Deploy on Hostinger (recommended)

<p align="center">
  <a href="https://www.hostinger.com/web-apps-hosting?REFERRALCODE=WACRMHOST">
    <img src="./.github/assets/hostinger-deploy.png" alt="Ship your Node.js app in one click — Deploy to Hostinger" width="1000">
  </a>
</p>
<p align="center">
  <a href="https://fabulacrm.tech/docs/deployment-hostinger?utm_source=github&amp;utm_medium=readme">
    <img src="https://img.shields.io/badge/Step--by--step_guide-fabulacrm.tech%2Fdocs-111?style=for-the-badge" alt="Step-by-step guide" height="44">
  </a>
</p>

**wacrm is built to run on [Hostinger](https://www.hostinger.com/web-apps-hosting?REFERRALCODE=WACRMHOST).**
It's the path we test, document, and recommend — and the fastest way
to get a production-grade CRM live without owning a VPS or a
Kubernetes cluster.

### Why Hostinger?

| | |
|---|---|
| **One-click Git deploy** | Import the repo, push to `main`, Hostinger builds and ships it. No SSH, no Docker, no CI to wire up — this repo's own `main` deploys this way. |
| **Managed Node.js** | Next.js 16 (App Router, server actions, ISR) runs out of the box on [Premium, Business, and Cloud](https://www.hostinger.com/web-apps-hosting?REFERRALCODE=WACRMHOST) shared plans. You don't manage Node versions, processes, or reverse proxies. |
| **Free SSL + free domain** | Automatic Let's Encrypt on your custom domain (or a free one included with annual plans). HTTPS is on by default — required for the WhatsApp Business webhook. |
| **Global CDN + LiteSpeed** | Static assets cached at the edge, dynamic routes served from LiteSpeed. Snappy dashboards out of the box, no Cloudflare setup required. |
| **Env vars + logs in hPanel** | Set the Supabase keys, `ENCRYPTION_KEY` and `META_APP_SECRET` from the panel, or import your local `.env` file there. Nothing secret goes in the repo. Live application logs in the same UI. |
| **DDoS protection + daily backups** | Built-in, no add-ons. The webhook endpoint is a public target — having protection at the edge matters. |
| **Cheaper than a VPS** | Plans start at a few dollars a month — order-of-magnitude less than a comparable managed Node.js host, and you don't pay extra for the database (that's Supabase). |
| **24/7 human support** | Live chat support in 20+ languages — useful when your CRM is the thing your team relies on to talk to customers. |

### The one-minute version

1. **Fork** this repo on GitHub.
2. In **hPanel → Websites → Create site**, pick **Web App** and
   import your fork. Hostinger detects Next.js and Node 22.
3. Add your Supabase + Meta env vars on the **Review build settings**
   screen.
4. Click **Deploy**. A test deploy of `main` went live in 1 minute.
   Every push to `main` after that redeploys.

Full walkthrough with screenshots:
**[fabulacrm.tech/docs/deployment-hostinger](https://fabulacrm.tech/docs/deployment-hostinger?utm_source=github&utm_medium=readme)**.

> _Note: wacrm is MIT-licensed and runs anywhere Node.js does
> (Vercel, Railway, your own VPS). Hostinger is recommended, not
> required._

## Local database setup

On Windows PowerShell, use "Copy-Item .env.local.example .env.local".
Keep this file in the project root (not src), replace the example values
with your existing project credentials, and restart the dev server.
Never put the service-role key in NEXT_PUBLIC_SUPABASE_ANON_KEY.
Missing public Supabase settings show setup guidance; API requests
return HTTP 503 with server_not_configured instead of a runtime crash.
For local testing on port 3003, run "npm.cmd run dev -- --port 3003".

## Documentation

Full self-host documentation — Supabase migrations, WhatsApp Business
API config, and production deploy — lives at
**[fabulacrm.tech/docs](https://fabulacrm.tech/docs?utm_source=github&utm_medium=readme)**.

Key pages:
- [Getting started](https://fabulacrm.tech/docs/getting-started?utm_source=github&utm_medium=readme)
- [Supabase setup](https://fabulacrm.tech/docs/supabase-setup?utm_source=github&utm_medium=readme)
- [WhatsApp setup](https://fabulacrm.tech/docs/whatsapp-setup?utm_source=github&utm_medium=readme)
- [Environment variables](https://fabulacrm.tech/docs/environment-variables?utm_source=github&utm_medium=readme)
- [Deploy on Hostinger](https://fabulacrm.tech/docs/deployment-hostinger?utm_source=github&utm_medium=readme)
- [Architecture](https://fabulacrm.tech/docs/architecture?utm_source=github&utm_medium=readme)
- [Troubleshooting](https://fabulacrm.tech/docs/troubleshooting?utm_source=github&utm_medium=readme)
- [WhatsApp connection troubleshooting](./docs/whatsapp-connection-troubleshooting.md)
  — what each "Save Configuration" error means, and the Meta code /
  trace id to quote to Meta support
- [Several WABAs on one deployment](./docs/multi-waba.md) — one Meta
  App or several; how `META_APP_SECRET` takes a comma-separated list
- [Rotating the encryption key](./docs/encryption-key-rotation.md) —
  add a newer key with `ENCRYPTION_KEYS`, re-encrypt stored secrets
  with `npm run secrets:reencrypt`, then retire the old key
- [Auth emails](./docs/auth-emails.md) — what Supabase must allow so
  confirmation and password-reset links come back to *your* domain
  instead of `localhost:3000`, and how `/auth/callback` handles them

- [AI provider connections](./docs/ai-providers.md) - fields, cloud authentication, and database migration

## Stack

- **App** — Next.js 16 (App Router), React 19, TypeScript, Tailwind v4.
- **Data** — Supabase (Postgres + Auth + Storage + RLS).
- **WhatsApp** — Meta Cloud API (official WhatsApp Business API).

## Contributing

This is a template, not a collaborative product — the expected flow is
fork → customise → deploy, **not** upstream contribution. Bug reports
and security issues are welcome; feature PRs often belong in your fork
rather than here. Details in
[`CONTRIBUTING.md`](./CONTRIBUTING.md) and
[`.github/SECURITY.md`](./.github/SECURITY.md).

## License

[MIT](./LICENSE). Fork it, brand it, host it.
