# DaniConnect hybrid milestone

Date: 2026-12-14

## Working URLs

| Surface | URL |
| --- | --- |
| App health | http://localhost:3000/api/health |
| Inbox | http://localhost:3000/inbox |
| Enquiries | http://localhost:3000/enquiries |
| Website chat settings | http://localhost:3000/settings?tab=website |
| CRM destinations | http://localhost:3000/settings?tab=crm |
| Widget embed | http://localhost:3000/widget/wg_e89c093835c2177921a96548/embed |
| Same-origin demo | http://localhost:3000/demo/chat?w=wg_e89c093835c2177921a96548 |
| Cross-origin demo | http://127.0.0.1:4173/?w=wg_e89c093835c2177921a96548&base=http://localhost:3000 |
| Mock CRM (not live) | http://localhost:3000/api/mock-crm/leads |

Start cross-origin demo: `node scripts/demo-external-site.mjs`

## Implemented

- P1: Website inbound → enquiry capture → AI when configured, else rule-bot; human send pauses AI (`ai_autoreply_disabled`); duplicate AI blocked when agent assigned/paused.
- P2: Widget settings (name, brand, logo URL, colors, welcome, suggested questions, reply modes, WhatsApp continue, origins, install snippet, preview + cross-origin demo links).
- P3: Continue-ref mint + claim on inbound WA text only; simulate claim script (`scripts/smoke-wa-claim.mjs`) — **not live Meta**.
- P4: Enquiries + attribution + CSV export UI.
- P5: Generic CRM destinations + outbox + local mock CRM receiver — **mock, not a live CRM**.

## Tests run

- `scripts/smoke-hybrid-chat.mjs` → 7/7
- `scripts/smoke-hybrid-turn2.mjs` → hybrid mode, 3 chips, Harbor Homes brand, bot reply
- `scripts/smoke-wa-claim.mjs` → `linked` (simulated)
- `scripts/smoke-crm-outbox.mjs` → delivered to mock CRM
- DB: enquiry + UTM/gclid attribution persisted

## Git

Changes are local on branch `daniconnect`; no new commit created in this pass (ask to commit if desired).

## Blockers / owner actions

1. **AI provider keys** — for real LLM replies (not rule-bot): Settings → AI / existing WACRM AI config; enable auto-reply. Until then hybrid uses rule-bot fallback.
2. **Meta WhatsApp credentials** — live inbound claim via webhook needs authorized Meta test app; use `/api/dev/simulate-whatsapp-continue` (admin) or `scripts/smoke-wa-claim.mjs` until then.
3. **Supabase secret API keys** — review newer `sb_secret_…` style keys before commercial deploy; do not rotate `ENCRYPTION_KEY` casually.
4. CRM destinations currently pointed at local mock only — replace with customer HTTPS endpoints for production.
