const BASE = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/$/, '')
const WIDGET = process.env.WIDGET_PUBLIC_ID || 'wg_e89c093835c2177921a96548'

const s = await fetch(`${BASE}/api/widget/session`, {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    Origin: 'http://127.0.0.1:4173',
  },
  body: JSON.stringify({ publicId: WIDGET }),
})
const sj = await s.json()
if (!s.ok) {
  console.error('session failed', sj)
  process.exit(1)
}

const m = await fetch(`${BASE}/api/widget/messages`, {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    Origin: 'http://127.0.0.1:4173',
    'X-Widget-Session': sj.sessionToken,
  },
  body: JSON.stringify({
    text: 'My name is Arjun Visitor, email arjun.visitor@example.com. What floor plans are available?',
    attribution: {
      utm_source: 'facebook',
      utm_campaign: 'retarget',
      fbclid: 'fb_demo_1',
      marketing_platform: 'meta',
    },
  }),
})
console.log('send', m.status)

await new Promise((r) => setTimeout(r, 2800))
const g = await fetch(`${BASE}/api/widget/messages`, {
  headers: {
    Origin: 'http://127.0.0.1:4173',
    'X-Widget-Session': sj.sessionToken,
  },
})
const gj = await g.json()
const bots = (gj.messages || []).filter((x) => x.sender_type === 'bot')
console.log('bot_count', bots.length)
console.log('last_bot', bots.at(-1)?.content_text)
console.log(
  'config',
  sj.config?.replyMode,
  'chips',
  (sj.config?.suggestedQuestions || []).length,
  'brand',
  sj.config?.brandName,
)

const wa = await fetch(`${BASE}/api/widget/continue-whatsapp`, {
  method: 'POST',
  headers: {
    Origin: 'http://127.0.0.1:4173',
    'X-Widget-Session': sj.sessionToken,
  },
})
const wj = await wa.json()
console.log('wa_ref', wj.reference?.slice(0, 20))

// Direct claim via service-role path is not public; exercise claim helper
// through the simulate endpoint only when authenticated. For smoke without
// cookies, verify hash lookup would find the minted row via public API shape.
console.log('wa_prefill_note', wj.note?.slice(0, 80))
