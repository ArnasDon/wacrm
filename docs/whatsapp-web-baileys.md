# WhatsApp Web (Baileys) provider

> **Status — foundation only (Phase 0/1).** The Cloud API remains the
> default and every existing account keeps working unchanged. This page
> documents the target design and the pieces already in the repository.
> The worker process, QR pairing UI/API, Baileys transport adapter, local
> template rendering, broadcast queue and media downloader land in the
> later phases; until then an account whose `whatsapp_config.provider` is
> `baileys` fails sends with a clear "transport not available" error.

wacrm can run a WhatsApp number through the **official Meta Cloud API**
(`provider = 'cloud_api'`, default) or through **WhatsApp Web via
[Baileys](https://github.com/WhiskeySockets/Baileys)** (`provider =
'baileys'`). The provider is a per-account column
(`whatsapp_config.provider`, migration 075), so both can coexist in one
deployment and an account can be rolled back by flipping the value back
to `cloud_api`.

## Risk: Baileys is unofficial

Baileys is a reverse-engineered WhatsApp Web multi-device client. It is
**not** an official WhatsApp/Meta API. WhatsApp can change the protocol,
rate-limit, or ban a number that uses it. The risks and the mitigations
are accepted product decisions:

- **Opt-in per account** — existing Cloud API accounts are untouched.
- **Conservative pacing** — no browser-driven bulk fan-out over a Web
  session; broadcasts go through a paced worker queue (Phase 4).
- **Stop on terminal errors** — `401 loggedOut`, `403 forbidden` and
  `440 connectionReplaced` stop the session instead of retrying.
- **Cloud API fallback** — keep the Meta credentials and webhook on file;
  flipping `provider` back to `cloud_api` is the rollback path.
- **Staged rollout** — internal test number first, then opt-in accounts,
  then default for new accounts. Meta-only code is retired only after all
  accounts have migrated and stayed stable for 30–60 days.

Read the [WhatsApp Business Terms](https://business.whatsapp.com/policy)
before enabling the provider on a production number.

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI[Settings / Inbox / Broadcasts]
  end
  subgraph Next["Next.js app (existing, port 3000)"]
    API[WhatsApp APIs: config / send / templates / broadcast]
    PIPE[Shared inbound pipeline]
    SEND[Transport factory + send-message]
    DB[(Supabase Postgres / Storage / Realtime)]
    OUT[Public webhooks / AI / automations / flows]
  end
  subgraph Worker["Baileys worker (Phase 2+)"]
    SM[SessionManager: one socket per account]
    AUTH[Auth store: Postgres schema or encrypted Supabase tables]
    NORM[Event normalizer]
    MEDIA[Inbound media downloader to chat-media]
    QUEUE[Outbound queue + pacer]
  end
  WA[WhatsApp Web multi-device]

  UI -- HTTPS/session --> API
  API -- connect/status/QR --> DB
  API -- send command / enqueue --> Worker
  SM <-- WebSocket --> WA
  SM -- creds/keys --> AUTH
  SM -- connection state --> DB
  SM -- normalized events --> PIPE
  NORM --> MEDIA
  QUEUE --> SM
  PIPE --> DB
  PIPE --> OUT
```

**Why a worker process.** A Baileys socket is a long-lived, stateful
WebSocket that must be the only socket for its account (WhatsApp kicks
duplicates with `440 connectionReplaced`) and must survive app deploys
and restarts. A Next.js route handler or `after()` callback cannot own
it. The primary deployment is a dedicated `worker` service next to the
app in Docker Compose; a single-process embedded mode
(`instrumentation.ts`, gated by `ENABLE_EMBEDDED_WHATSAPP_WORKER`) is a
fallback for hosts that cannot run a second container, and is **single
replica only** (with a startup warning and a DB lease).

## What is already implemented

- **Pinned dependencies** — `baileys` `7.4.0`, `qrcode` `1.5.4`, `pg`
  `8.23.1` (plus `@types/qrcode`, `@types/pg`) are exact-pinned in
  `package.json`. CI runs `npm audit --omit=dev --audit-level=high` as a
  separate **Dependency audit (production)** job.
- **Schema** — `supabase/migrations/075_whatsapp_provider.sql` adds
  `whatsapp_config.provider` (`cloud_api` default, CHECK allows
  `cloud_api` / `baileys`), makes the Meta-only `phone_number_id` and
  `access_token` nullable for Baileys rows, replaces the full
  `UNIQUE(phone_number_id)` with a partial unique index, and grants
  `SELECT (provider)` to members while keeping secrets hidden.
  `080_messages_provider_key.sql` adds `messages.provider` and
  `messages.whatsapp_message_key` (Baileys message key JSONB) plus a
  partial expression index. Both migrations are idempotent and covered by
  `supabase/ci/*.sql`.
- **Shared inbound pipeline** — `src/lib/whatsapp/inbound-pipeline.ts`
  owns contact/conversation resolution, reactions, idempotent message
  insert, unread bump, broadcast-reply flagging, flows, automations, AI
  auto-reply and public webhooks. `src/lib/whatsapp/events.ts` defines
  the provider-neutral `NormalizedInboundEvent` shapes. The Meta webhook
  route (`src/app/api/whatsapp/webhook/route.ts`) keeps signature
  verification, app binding and media verification/mirroring, maps its
  payload into those events and calls the pipeline.
- **Transport abstraction** — `src/lib/whatsapp/transport.ts` defines
  `WhatsAppTransport` and `getTransport(accountId, options)` reading
  `whatsapp_config.provider` (missing/unknown values default to
  `cloud_api`). `src/lib/whatsapp/transport-meta.ts` wraps the existing
  `meta-api.ts` calls with zero behavior change. The composer,
  `/api/v1/messages`, reactions, broadcasts (dashboard, API and resume),
  automations, flows and AI auto-reply all send through the transport.
  `provider = 'baileys'` currently throws `TransportUnavailableError`.
- **Docs** — this page.

### Migrations for existing deployments

Apply `075_whatsapp_provider.sql` and `080_messages_provider_key.sql`
before restarting on this version. Both are additive and idempotent; the
new code writes `messages.provider` (and `whatsapp_message_key` for
Baileys rows), so the columns must exist first.

## Planned: worker deployment (Phase 2+)

Docker Compose gains a `worker` service built from the same repository,
with its own entrypoint (`worker/index.ts`). The app and worker talk over
the internal Docker network only:

- App → worker: `POST {WHATSAPP_WORKER_URL}/internal/send` (single sends
  with synchronous semantics) and session commands
  (`connect`/`status`/`disconnect`/`logout`/`restart`). Every call is
  authenticated with `WHATSAPP_WORKER_SECRET` (constant-time compare).
- Worker → app: `POST /api/internal/whatsapp/events` carrying normalized
  events, authenticated with the same secret. The route feeds
  `inbound-pipeline.ts`; idempotent inserts on
  `(conversation_id, message_id)` protect against retries.
- Worker `/health` returns session/queue status; the port is never
  published publicly.

Environment variables (names only — never commit values):

| Variable | Purpose |
| --- | --- |
| `WHATSAPP_WORKER_SECRET` | Shared secret for Next ↔ worker internal calls; long random value, set on both services |
| `WHATSAPP_WORKER_URL` | Internal worker URL (e.g. `http://worker:3100`) |
| `SUPABASE_DB_URL` | Direct Postgres/pooler connection for the official Baileys auth store; server/worker only, never exposed to the browser |
| `ENABLE_EMBEDDED_WHATSAPP_WORKER` | Embedded single-process fallback (default `false`; single replica only) |
| `WHATSAPP_WORKER_PORT` | Internal listen port for the worker |
| `WHATSAPP_SEND_RATE_PER_SEC`, `WHATSAPP_SEND_BURST` | Per-account pacing for the outbound queue (final names settled with the queue in Phase 4) |

Meta variables (`META_APP_SECRET`, `META_APP_ID`, `META_API_VERSION`,
`WHATSAPP_TEMPLATES_DRY_RUN`) stay required while any Cloud API account
exists. They are removed only after the dual-provider sunset.

## Auth state (Phase 2+)

A Baileys session is only as durable as its auth state: `creds` (noise
keys, identity key pair, registration id, device list) plus the Signal
key store (pre-keys, sessions, identity keys, app-state sync keys, LID
mappings, message secrets). Losing it forces a new QR pairing; leaking it
lets someone impersonate the session.

- **Primary:** Baileys' official Postgres auth store (`pg`) in a
  dedicated schema and restricted role, reached through
  `SUPABASE_DB_URL`. The schema is not exposed through PostgREST; only
  the worker role can use it.
- **Alternative** (when no direct Postgres role is available): a custom
  Supabase service-role store with values encrypted by the existing
  `ENCRYPTION_KEY` keyring, RLS enabled, no client grants.
- **Logout/401:** clear the account's auth rows and mark the session
  `logged_out`.
- **Backups:** auth tables are part of the database backup; restoring
  them can revive a session, so treat backups as secrets. Rotate keys
  with the existing `docs/encryption-key-rotation.md` procedure if the
  encrypted store is used.

## QR pairing (Phase 2+)

- Admin-only session endpoints under `/api/whatsapp/session/*`
  (`connect`, `status`, `disconnect`, `logout`, `restart`) using the
  existing role checks and rate limits.
- The worker emits a short-lived QR string (never logged, never stored
  long-term); the settings UI renders it with `qrcode`, shows an expiry
  countdown and polls status while pairing.
- One session per account (`whatsapp_config.account_id` is unique);
  history sync, groups, status broadcasts and newsletters stay out of
  scope.

## Session lifecycle and disconnect codes (Phase 2+)

`disconnected → pairing → connecting → connected → reconnecting →
connected`, with terminal/attention states `logged_out`, `banned`,
`conflict`, `error`.

| Code | Meaning | Action |
| --- | --- | --- |
| `401 loggedOut` | Session unlinked from the phone / creds invalid | Stop reconnect, clear auth state, mark `logged_out`, prompt a new QR |
| `403 forbidden` | Number banned/blocked | Stop reconnect, mark `banned`, show guidance |
| `411 multideviceMismatch` | Multi-device protocol mismatch | Stop; update the Baileys dependency/client version |
| `440 connectionReplaced` | Another socket connected with the same session | Stop this socket, mark `conflict`; check the single-socket lease |
| `515 restartRequired` | Server asks for a restart after pairing/init | Restart the socket once with backoff |
| `408` / `428` / `500` / `503` | Transient / timeout / rate / upstream | Reconnect with exponential backoff + jitter, capped attempts |

## Templates, interactive messages and the 24-hour window

- **Local templates (Phase 4):** the `message_templates` table, picker,
  broadcast/automation/flow/API/MCP contracts stay as they are. For
  Baileys accounts, submit creates/updates a local row without Meta
  approval; the renderer produces text/media/interactive content from
  the stored header/body/footer/buttons. Meta's submit/sync/webhook
  lifecycle remains for `cloud_api` accounts until sunset.
- **Interactive (Phase 3):** the same limits (3 reply buttons, list
  sections/rows) and the same stored `interactive_payload`; native
  interactive payloads where supported, numbered-text fallback otherwise.
- **24-hour guardrail:** WhatsApp Web has no Meta-enforced customer
  service window; wacrm keeps its existing 24-hour timer/template gate
  as a product/compliance guardrail.
- **Inbound media:** downloaded and stored in the private `chat-media`
  bucket at ingest (mandatory for Baileys, since the message keys are the
  only way to decrypt later). `mirror_inbound_media` remains a legacy
  Meta toggle.

## Broadcast pacing (Phase 4)

Broadcasts for Baileys accounts are enqueued (`whatsapp_outbound_queue`)
and sent by the worker with a per-account token bucket, randomized delay,
retry/backoff, idempotency keys and stop conditions on disconnect/ban.
The browser polls broadcast status instead of driving batches; the
existing broadcast tables, wizard, statuses, resume endpoint and public
API/MCP contracts stay unchanged. Default pacing is deliberately
conservative and configurable through the env vars above.

## Dependency pinning and upgrade cadence

- `baileys` is pinned to an exact version (currently `7.4.0`) — never a
  caret range. `qrcode` and `pg` are exact-pinned too.
- CI runs `npm audit --omit=dev --audit-level=high`; a high-severity
  production advisory fails the build.
- Review Baileys releases and security advisories regularly (six
  advisories were published in December 2026 alone). Upgrade cadence:
  1. Read the Baileys release notes and advisory list.
  2. Bump the exact pin and update `package-lock.json` (`npm ci` must stay
     clean and the audit job green).
  3. Run lint, typecheck, unit tests and build; then smoke-test pairing,
     text/media send/receive, receipts and reconnection on the test
     number.
  4. Deploy to the test account first; roll back by pinning the previous
     version (auth state schema changes, if any, must be handled before
     rolling back).

## Troubleshooting (Phase 2+)

- **QR expired / keeps refreshing** — restart the pairing from Settings →
  WhatsApp; make sure only one worker instance owns the account.
- **`logged_out` after a phone update** — the phone unlinked the device;
  connect again and scan a new QR.
- **`conflict` (440)** — another process or device is using the same
  session. Check that the embedded worker is not running alongside the
  worker service, and that only one replica holds the account lease.
- **`banned` (403)** — stop using the number for automation and review
  pacing; contact WhatsApp support if the number was blocked in error.
- **Worker cannot start** — verify `SUPABASE_DB_URL` (if the Postgres
  auth store is used), `WHATSAPP_WORKER_SECRET` on both services, and the
  worker `/health` endpoint on the internal network.
- **Sends fail with `whatsapp_provider_unavailable`** — the account is
  set to `baileys` on a build where the Baileys transport is not enabled
  yet; set `whatsapp_config.provider` back to `cloud_api` (and keep the
  Meta credentials on file) until the worker phase is deployed.
