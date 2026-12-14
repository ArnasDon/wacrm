/**
 * DaniConnect hybrid chat smoke (no secrets printed).
 * Tests public widget session/messages/continue + mock CRM + optional auth flows.
 *
 * Usage:
 *   node scripts/smoke-hybrid-chat.mjs
 * Env:
 *   BASE_URL=http://localhost:3000
 *   WIDGET_PUBLIC_ID=wg_...
 */
const BASE = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/$/, '')
const WIDGET =
  process.env.WIDGET_PUBLIC_ID || 'wg_e89c093835c2177921a96548'

const results = []

async function step(name, fn) {
  try {
    const detail = await fn()
    results.push({ name, ok: true, detail })
    console.log(`OK  ${name}${detail ? ` — ${detail}` : ''}`)
  } catch (err) {
    results.push({ name, ok: false, detail: err instanceof Error ? err.message : String(err) })
    console.log(`FAIL ${name} — ${err instanceof Error ? err.message : err}`)
  }
}

async function json(res) {
  const text = await res.text()
  try {
    return JSON.parse(text)
  } catch {
    throw new Error(`Non-JSON ${res.status}: ${text.slice(0, 120)}`)
  }
}

await step('health', async () => {
  const res = await fetch(`${BASE}/api/health`)
  if (res.status !== 200) throw new Error(`status ${res.status}`)
  return '200'
})

let sessionToken = null
let visitorKey = null

await step('widget session (Origin 4173)', async () => {
  const res = await fetch(`${BASE}/api/widget/session`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'http://127.0.0.1:4173',
    },
    body: JSON.stringify({ publicId: WIDGET }),
  })
  const data = await json(res)
  if (!res.ok) throw new Error(data.error || `status ${res.status}`)
  sessionToken = data.sessionToken
  visitorKey = data.visitorKey
  if (!sessionToken) throw new Error('no sessionToken')
  return `visitor=${visitorKey?.slice(0, 10)}… mode=${data.config?.replyMode}`
})

await step('visitor message + attribution', async () => {
  const res = await fetch(`${BASE}/api/widget/messages`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'http://127.0.0.1:4173',
      'X-Widget-Session': sessionToken,
    },
    body: JSON.stringify({
      text: 'Hi, I am Priya Demo, email priya.demo@example.com phone +919876543210. Looking for a 2BHK near Kochi.',
      attribution: {
        utm_source: 'google',
        utm_medium: 'cpc',
        utm_campaign: 'demo_spring',
        gclid: 'gclid_smoke_001',
        landing_page: 'http://127.0.0.1:4173/',
        marketing_platform: 'google',
      },
    }),
  })
  const data = await json(res)
  if (!res.ok) throw new Error(data.error || `status ${res.status}`)
  return `msg=${data.message?.id?.slice(0, 8)}…`
})

await step('wait for bot/AI reply', async () => {
  for (let i = 0; i < 8; i++) {
    await new Promise((r) => setTimeout(r, 900))
    const res = await fetch(`${BASE}/api/widget/messages`, {
      headers: {
        Origin: 'http://127.0.0.1:4173',
        'X-Widget-Session': sessionToken,
      },
    })
    const data = await json(res)
    const bots = (data.messages || []).filter(
      (m) => m.sender_type === 'bot' || m.sender_type === 'agent' || m.ai_generated,
    )
    if (bots.length) {
      return `replies=${bots.length} last="${String(bots.at(-1).content_text || '').slice(0, 60)}"`
    }
  }
  throw new Error('no bot reply within timeout (AI keys may be missing; rule-bot should still reply)')
})

await step('mint WhatsApp continue ref', async () => {
  const res = await fetch(`${BASE}/api/widget/continue-whatsapp`, {
    method: 'POST',
    headers: {
      Origin: 'http://127.0.0.1:4173',
      'X-Widget-Session': sessionToken,
    },
  })
  const data = await json(res)
  if (!res.ok) throw new Error(data.error || `status ${res.status}`)
  if (!data.reference?.startsWith('dcwa_')) throw new Error('bad reference')
  return `${data.reference.slice(0, 14)}… (click≠claim)`
})

await step('mock CRM POST', async () => {
  const res = await fetch(`${BASE}/api/mock-crm/leads`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      enquiry_number: 'ENQ-SMOKE',
      name: 'Priya Demo',
      email: 'priya.demo@example.com',
      mock: true,
    }),
  })
  const data = await json(res)
  if (res.status !== 201) throw new Error(data.error || `status ${res.status}`)
  if (data.liveCrm) throw new Error('mock marked as live')
  return `id=${data.id}`
})

await step('unauthorized widget without session', async () => {
  const res = await fetch(`${BASE}/api/widget/messages`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'http://127.0.0.1:4173',
    },
    body: JSON.stringify({ text: 'should fail' }),
  })
  if (res.status === 401 || res.status === 403) return `status ${res.status}`
  throw new Error(`expected 401/403 got ${res.status}`)
})

const failed = results.filter((r) => !r.ok)
console.log('\n--- summary ---')
console.log(`passed ${results.length - failed.length}/${results.length}`)
if (failed.length) process.exitCode = 1
