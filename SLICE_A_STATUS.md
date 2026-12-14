# Slice A — Website live chat (status)

**Date:** 2026-12-14  
**App:** http://localhost:3000  
**Migration:** `070_website_live_chat` applied on `gnswonieyxnqksfgeuut`

## What shipped

- DB: `website_sites`, `website_widgets`, `website_visitor_sessions`, `website_whatsapp_links`; `conversations.channel` / `widget_id`; `contacts.website_visitor_key`
- Public APIs: `/api/widget/session`, `/api/widget/messages`, `/api/widget/continue-whatsapp` (origin allow-list, rate limits, signed sessions)
- Embed UI: `/widget/[publicId]/embed` (iframe)
- Loader: `/daniconnect-widget.js`
- Demo site: `/demo/chat?w=<public_id>`
- Admin: Settings → **Website chat** (`/settings?tab=website`)
- Inbox: **Web** badge + **Website chat** filter
- Agent replies on website threads persist without Meta (`sendMessageToConversation` branch)

## How to try it

1. Paste `SUPABASE_SERVICE_ROLE_KEY` into `.env.local` and restart `npm run dev` (required for widget APIs).
2. Sign in → Settings → Website chat → create a site + widget (include `http://localhost:3000` in allowed origins).
3. Open `/demo/chat?w=<public_id>` and send a message.
4. Inbox → filter **Website chat** → reply as agent.

## Tests

| Kind | Result |
| --- | --- |
| Source / unit | `origin.test.ts`, `inbox-filters.test.ts` pass |
| Typecheck | Pass |
| `/api/health` | **200** `database: ok` (service-role configured) |
| Runtime widget E2E | Pass — session/message APIs, embed consent+send, inbox Web badge, agent reply without Meta |
| Tenant isolation | Pass — account B RLS sees 0 of account A website conversations |
| Demo page | `/demo/chat?w=…` 200 |
| Live WhatsApp continue | Correlation mint **201**; inbound claim not wired yet |

## Still open (Slice A follow-ups)

- AI auto-reply on visitor messages: hooked via `scheduleWebsiteInboundDispatch` + website branch in `engineSendText` (needs account AI config enabled)
- Flow/automation nodes that call Meta are still WhatsApp-only; text AI path works on web
- WhatsApp inbound claim of continue-reference
- Hindi / Telugu widget catalogues (structure ready via `languages[]`)
- Authenticated dashboard tour still needs owner signup + service role

## Next

Slice B (enquiries + attribution) after you confirm Slice A runtime smoke test, or continue hardening A once service role is present.
