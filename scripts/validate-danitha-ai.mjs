/**
 * Validate Danitha Digital AI chatbot (genuine OpenAI when configured).
 * Never prints API keys or encrypted secrets.
 */
import { createClient } from '@supabase/supabase-js'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

function loadEnv() {
  const raw = readFileSync(resolve(process.cwd(), '.env.local'), 'utf8')
  const env = {}
  for (const line of raw.split(/\r?\n/)) {
    if (!line || line.startsWith('#')) continue
    const i = line.indexOf('=')
    if (i < 0) continue
    env[line.slice(0, i).trim()] = line.slice(i + 1).trim()
  }
  return env
}

const env = loadEnv()
const BASE = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/$/, '')
const WIDGET = process.env.DANITHA_WIDGET_PUBLIC_ID
const EMAIL = 'baseline-owner-a@danithadigital.com'
const PASSWORD = 'BaselineTest-A-2026!'

const report = {
  timestamp: new Date().toISOString(),
  liveAi: false,
  ruleBotFallback: false,
  mockCrm: false,
  simulatedWhatsapp: false,
  checks: [],
  kbQuestions: [],
  leadTests: [],
  blockers: [],
}

function ok(name, detail) {
  report.checks.push({ name, ok: true, detail })
  console.log(`OK  ${name}${detail ? ` — ${detail}` : ''}`)
}
function fail(name, detail) {
  report.checks.push({ name, ok: false, detail })
  console.log(`FAIL ${name} — ${detail}`)
}

async function authCookie() {
  const anon = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY)
  const { data, error } = await anon.auth.signInWithPassword({
    email: EMAIL,
    password: PASSWORD,
  })
  if (error) throw new Error(error.message)
  const projectRef = new URL(env.NEXT_PUBLIC_SUPABASE_URL).host.split('.')[0]
  const cookieName = `sb-${projectRef}-auth-token`
  return {
    cookie: `${cookieName}=${encodeURIComponent(JSON.stringify(data.session))}`,
    token: data.session.access_token,
    admin: createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false },
    }),
  }
}

async function json(res) {
  const text = await res.text()
  try {
    return JSON.parse(text)
  } catch {
    throw new Error(`Non-JSON ${res.status}: ${text.slice(0, 160)}`)
  }
}

const auth = await authCookie()
const db = auth.admin

// Resolve widget
let publicId = WIDGET
if (!publicId) {
  const { data: w } = await db
    .from('website_widgets')
    .select('public_id')
    .eq('name', 'Danitha Digital AI Assistant')
    .eq('is_active', true)
    .maybeSingle()
  publicId = w?.public_id
}
if (!publicId) {
  fail('widget', 'Danitha Digital AI Assistant not found')
  writeFileSync('DANITHA_VALIDATION.json', JSON.stringify(report, null, 2))
  process.exit(1)
}
report.widgetPublicId = publicId
ok('widget', publicId)

// AI config (no secrets)
const cfgRes = await fetch(`${BASE}/api/ai/config`, {
  headers: { Cookie: auth.cookie },
})
const cfg = await json(cfgRes)
report.aiConfig = {
  configured: !!cfg.configured,
  provider: cfg.provider ?? null,
  model: cfg.model ?? null,
  is_active: cfg.is_active ?? null,
  auto_reply_enabled: cfg.auto_reply_enabled ?? null,
  has_key: !!cfg.has_key,
  has_embeddings_key: !!cfg.has_embeddings_key,
  has_system_prompt: !!(cfg.system_prompt && String(cfg.system_prompt).trim()),
  system_prompt_chars: cfg.system_prompt ? String(cfg.system_prompt).length : 0,
}

if (!cfg.configured || !cfg.has_key) {
  fail(
    'openai_config',
    'AI provider not saved. Open http://localhost:3000/agents → Setup → enter key → Test key → enable assistant + auto-reply → Save',
  )
  report.blockers.push(
    'Save OpenAI config on Agents → Setup (provider, key, embeddings, Enable assistant, Auto-reply, Save). KB docs alone are not enough.',
  )
} else {
  ok(
    'openai_config',
    `${cfg.provider}/${cfg.model} active=${cfg.is_active} auto=${cfg.auto_reply_enabled} emb=${cfg.has_embeddings_key}`,
  )
  if (!cfg.is_active || !cfg.auto_reply_enabled) {
    fail('auto_reply', 'Enable assistant and Auto-reply on Agents → Setup, then Save')
    report.blockers.push('Enable assistant + Auto-reply must both be ON')
  } else {
    ok('auto_reply', 'enabled')
  }
}

// KB stats
const { data: docs } = await db
  .from('ai_knowledge_documents')
  .select('id, title')
  .eq(
    'account_id',
    (
      await db
        .from('website_widgets')
        .select('account_id')
        .eq('public_id', publicId)
        .single()
    ).data.account_id,
  )
const docIds = (docs || []).map((d) => d.id)
const { data: chunks } = docIds.length
  ? await db
      .from('ai_knowledge_chunks')
      .select('id, embedding')
      .in('document_id', docIds)
  : { data: [] }
const embedded = (chunks || []).filter((c) => c.embedding != null).length
report.knowledge = {
  documents: (docs || []).length,
  chunks: (chunks || []).length,
  embeddedChunks: embedded,
  titles: (docs || []).map((d) => d.title),
}
ok(
  'knowledge_base',
  `${report.knowledge.documents} docs / ${report.knowledge.chunks} chunks / ${embedded} embedded`,
)
if (cfg.has_embeddings_key && embedded === 0) {
  fail(
    'embeddings_index',
    'Embeddings key present but 0 embedded chunks — open Agents → Setup → Knowledge → Reindex',
  )
  report.blockers.push('Reindex knowledge base for semantic retrieval')
} else if (embedded > 0) {
  ok('embeddings_index', `${embedded} chunks with embeddings`)
} else {
  ok('embeddings_index', 'lexical-only (no embeddings yet)')
}

// Optional credential test using stored key (no key printed)
if (cfg.configured && cfg.has_key && cfg.provider && cfg.model) {
  const testRes = await fetch(`${BASE}/api/ai/test`, {
    method: 'POST',
    headers: {
      Cookie: auth.cookie,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      provider: cfg.provider,
      model: cfg.model,
      // omit api_key → reuse stored encrypted key
    }),
  })
  const testBody = await json(testRes)
  if (testRes.ok && testBody.ok) {
    ok('provider_connectivity', 'stored key validated against provider')
  } else {
    fail('provider_connectivity', testBody.error || `status ${testRes.status}`)
    report.blockers.push('Fix OpenAI key/model via Agents → Setup → Test key')
  }
}

// Playground probe (same path as auto-reply)
if (cfg.configured && cfg.is_active) {
  const play = await fetch(`${BASE}/api/ai/playground`, {
    method: 'POST',
    headers: {
      Cookie: auth.cookie,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      message: 'What services does Danitha Digital provide?',
    }),
  })
  const playBody = await json(play)
  if (play.ok && playBody.reply) {
    report.liveAi = true
    ok('playground_live_ai', playBody.reply.slice(0, 120))
    report.playgroundSample = playBody.reply.slice(0, 400)
  } else {
    fail('playground_live_ai', playBody.error || `status ${play.status}`)
  }
}

const QUESTIONS = [
  'What services does Danitha Digital provide?',
  'Who is the founder of Danitha Digital?',
  "What is Dani Manohar's professional experience?",
  'Do you provide Google Ads and Meta Ads services?',
  'Can you develop an AI chatbot for my website?',
  'Can you develop a WhatsApp chatbot?',
  'Can you connect a chatbot to my existing custom CRM?',
  'Can you help automate my business using n8n or Make?',
  'Do you provide corporate training?',
  'Can Dani Manohar conduct a guest lecture at our college?',
  'Where is your office located?',
  'How much does a chatbot cost?',
  'Can you guarantee 100 leads every month?',
  'నాకు ఒక వెబ్‌సైట్ కావాలి.',
  'I want to speak directly with Manohar.',
]

async function widgetSession() {
  const res = await fetch(`${BASE}/api/widget/session`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'http://127.0.0.1:4174',
    },
    body: JSON.stringify({ publicId }),
  })
  const data = await json(res)
  if (!res.ok) throw new Error(data.error || `session ${res.status}`)
  return data
}

async function sendAndWait(sessionToken, text, attribution) {
  const body = { text }
  if (attribution) body.attribution = attribution
  const res = await fetch(`${BASE}/api/widget/messages`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'http://127.0.0.1:4174',
      'X-Widget-Session': sessionToken,
    },
    body: JSON.stringify(body),
  })
  const data = await json(res)
  if (!res.ok) throw new Error(data.error || `send ${res.status}`)

  let lastAi = null
  let lastBot = null
  for (let i = 0; i < 12; i++) {
    await new Promise((r) => setTimeout(r, 900))
    const g = await fetch(`${BASE}/api/widget/messages`, {
      headers: {
        Origin: 'http://127.0.0.1:4174',
        'X-Widget-Session': sessionToken,
      },
    })
    const gj = await json(g)
    const msgs = gj.messages || []
    lastAi = [...msgs].reverse().find((m) => m.ai_generated === true) || lastAi
    lastBot = [...msgs].reverse().find((m) => m.sender_type === 'bot') || lastBot
    if (lastAi) break
    // If auto-reply off, rule-bot may still reply
    if (lastBot && i >= 3) break
  }
  return { visitorMsg: data.message, lastAi, lastBot }
}

if (cfg.configured && cfg.is_active && cfg.auto_reply_enabled) {
  console.log('\n--- KB accuracy (widget, live AI) ---')
  const session = await widgetSession()
  for (const q of QUESTIONS) {
    try {
      const { lastAi, lastBot } = await sendAndWait(session.sessionToken, q)
      const reply = lastAi || lastBot
      const row = {
        q,
        aiGenerated: !!lastAi,
        reply: (reply?.content_text || '').slice(0, 280),
      }
      report.kbQuestions.push(row)
      console.log(
        `${lastAi ? 'AI ' : 'BOT'} ${q.slice(0, 48)} → ${(row.reply || '(none)').slice(0, 90)}`,
      )
      if (lastAi) report.liveAi = true
      else report.ruleBotFallback = true
    } catch (err) {
      report.kbQuestions.push({
        q,
        error: err instanceof Error ? err.message : String(err),
      })
      console.log(`ERR ${q} — ${err}`)
    }
  }

  // Lead qualification synthetic scenarios
  console.log('\n--- Lead qualification ---')
  const leads = [
    {
      name: 'Real estate lead gen',
      lines: [
        'We are a real estate company needing lead generation in Hyderabad.',
        'My name is Kavya Reddy, company Sunrise Estates, email kavya.reddy.synth@example.com phone +919811122233. Budget around mid-range, timeline 30 days.',
      ],
    },
    {
      name: 'AI website chatbot',
      lines: [
        'We need an AI chatbot for our website.',
        'I am Rohan Mehta from BluePeak Retail, rohan.mehta.synth@example.com, +919822233344. Existing site is bluepeak.example. Timeline ASAP.',
      ],
    },
  ]

  for (const lead of leads) {
    const s = await widgetSession()
    let last = null
    for (const line of lead.lines) {
      last = await sendAndWait(s.sessionToken, line, {
        utm_source: 'demo',
        utm_medium: 'local_site',
        utm_campaign: 'danitha_ai_validation',
        gclid: 'gclid_danitha_demo_001',
        marketing_platform: 'demo',
      })
    }
    // Lookup enquiry
    await new Promise((r) => setTimeout(r, 1500))
    const { data: enq } = await db
      .from('enquiries')
      .select(
        'id, enquiry_number, name, email, phone, requirement, channel, qualification_status, conversation_id',
      )
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    report.leadTests.push({
      scenario: lead.name,
      aiGenerated: !!last?.lastAi,
      enquiry: enq,
    })
    console.log(
      `LEAD ${lead.name} → ${enq?.enquiry_number || 'none'} ai=${!!last?.lastAi}`,
    )
  }
} else {
  report.blockers.push(
    'Skipped live widget AI/KB tests until OpenAI config is saved with assistant + auto-reply enabled',
  )
}

writeFileSync(
  resolve(process.cwd(), 'DANITHA_VALIDATION.json'),
  JSON.stringify(report, null, 2),
)
console.log('\nWrote DANITHA_VALIDATION.json')
const failed = report.checks.filter((c) => !c.ok)
process.exitCode = failed.length || report.blockers.length ? 1 : 0
