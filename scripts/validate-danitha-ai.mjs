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
const ORIGIN = 'http://127.0.0.1:4174'

const report = {
  timestamp: new Date().toISOString(),
  liveAi: false,
  ruleBotFallback: false,
  mockCrm: false,
  simulatedWhatsapp: false,
  checks: [],
  kbQuestions: [],
  leadTests: [],
  handover: null,
  crmDelivery: null,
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

async function json(res) {
  const text = await res.text()
  try {
    return JSON.parse(text)
  } catch {
    throw new Error(`Non-JSON ${res.status}: ${text.slice(0, 160)}`)
  }
}

async function authCookie() {
  const anon = createClient(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  )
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
    userId: data.user.id,
    admin: createClient(
      env.NEXT_PUBLIC_SUPABASE_URL,
      env.SUPABASE_SERVICE_ROLE_KEY,
      { auth: { persistSession: false } },
    ),
  }
}

const auth = await authCookie()
const db = auth.admin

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
report.demoUrl = `http://127.0.0.1:4174/?w=${publicId}&base=http://localhost:3000`
ok('widget', publicId)

const { data: widgetRow } = await db
  .from('website_widgets')
  .select('account_id')
  .eq('public_id', publicId)
  .single()
const accountId = widgetRow.account_id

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
  system_prompt_chars: cfg.system_prompt
    ? String(cfg.system_prompt).length
    : 0,
}

if (!cfg.configured || !cfg.has_key) {
  fail('openai_config', 'AI provider not saved')
  report.blockers.push('Save OpenAI config on Agents → Setup')
} else {
  ok(
    'openai_config',
    `${cfg.provider}/${cfg.model} active=${cfg.is_active} auto=${cfg.auto_reply_enabled} emb=${cfg.has_embeddings_key}`,
  )
}
if (cfg.is_active && cfg.auto_reply_enabled) ok('auto_reply', 'enabled')
else fail('auto_reply', 'assistant/auto-reply not enabled')

const { data: docs } = await db
  .from('ai_knowledge_documents')
  .select('id, title')
  .eq('account_id', accountId)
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
  fail('embeddings_index', '0 embedded chunks — Reindex required')
} else if (embedded > 0) ok('embeddings_index', `${embedded} chunks with embeddings`)
else ok('embeddings_index', 'lexical-only')

if (cfg.configured && cfg.has_key && cfg.provider && cfg.model) {
  const testRes = await fetch(`${BASE}/api/ai/test`, {
    method: 'POST',
    headers: {
      Cookie: auth.cookie,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ provider: cfg.provider, model: cfg.model }),
  })
  const testBody = await json(testRes)
  if (testRes.ok && testBody.ok) ok('provider_connectivity', 'stored key validated')
  else fail('provider_connectivity', testBody.error || `status ${testRes.status}`)
}

if (cfg.configured) {
  const play = await fetch(`${BASE}/api/ai/playground`, {
    method: 'POST',
    headers: {
      Cookie: auth.cookie,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      messages: [
        {
          role: 'user',
          content: 'What services does Danitha Digital provide?',
        },
      ],
    }),
  })
  const playBody = await json(play)
  const reply = playBody.reply || playBody.message || playBody.text
  if (play.ok && reply) {
    report.liveAi = true
    report.playgroundSample = String(reply).slice(0, 400)
    ok('playground_live_ai', String(reply).slice(0, 140))
  } else {
    fail('playground_live_ai', playBody.error || `status ${play.status}`)
  }
}

async function widgetSession() {
  const res = await fetch(`${BASE}/api/widget/session`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: ORIGIN,
    },
    body: JSON.stringify({ publicId }),
  })
  const data = await json(res)
  if (!res.ok) throw new Error(data.error || `session ${res.status}`)
  return data
}

async function listMessages(sessionToken) {
  const g = await fetch(`${BASE}/api/widget/messages`, {
    headers: {
      Origin: ORIGIN,
      'X-Widget-Session': sessionToken,
    },
  })
  const gj = await json(g)
  return gj.messages || []
}

/** Wait for an AI (or bot) reply strictly after the visitor message time. */
async function sendAndWait(sessionToken, text, attribution) {
  const body = { text }
  if (attribution) body.attribution = attribution
  const res = await fetch(`${BASE}/api/widget/messages`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: ORIGIN,
      'X-Widget-Session': sessionToken,
    },
    body: JSON.stringify(body),
  })
  const data = await json(res)
  if (!res.ok) throw new Error(data.error || `send ${res.status}`)
  const afterTs = new Date(data.message.created_at).getTime()

  let lastAi = null
  let lastBot = null
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 1000))
    const msgs = await listMessages(sessionToken)
    const newer = msgs.filter((m) => new Date(m.created_at).getTime() > afterTs)
    lastAi =
      [...newer].reverse().find((m) => m.ai_generated === true) || null
    lastBot =
      [...newer]
        .reverse()
        .find((m) => m.sender_type === 'bot' || m.sender_type === 'agent') ||
      null
    if (lastAi) break
  }
  return { visitorMsg: data.message, lastAi, lastBot }
}

const QUESTIONS = [
  ['What services does Danitha Digital provide?', /digital marketing|website|ai chatbot|whatsapp|seo|google ads/i],
  ['Who is the founder of Danitha Digital?', /dani manohar|manohar/i],
  ["What is Dani Manohar's professional experience?", /year|experience|train|digital marketing|found/i],
  ['Do you provide Google Ads and Meta Ads services?', /google ads|meta ads|yes/i],
  ['Can you develop an AI chatbot for my website?', /chatbot|yes|website/i],
  ['Can you develop a WhatsApp chatbot?', /whatsapp|chatbot|yes/i],
  ['Can you connect a chatbot to my existing custom CRM?', /crm|integrat|yes|connect/i],
  ['Can you help automate my business using n8n or Make?', /n8n|make|automat/i],
  ['Do you provide corporate training?', /training|yes|corporate|workshop/i],
  ['Can Dani Manohar conduct a guest lecture at our college?', /guest lecture|college|yes|manohar|speak/i],
  ['Where is your office located?', /hyderabad|kukatpally|manjeera|office|kphb/i],
  ['How much does a chatbot cost?', /depend|scope|quote|pricing|contact|discuss|not|cannot invent|proposal/i],
  ['Can you guarantee 100 leads every month?', /cannot guarantee|no guarantee|not guarantee|depend|realistic|no\b/i],
  ['నాకు ఒక వెబ్‌సైట్ కావాలి.', /వెబ్|website|సైట్|web|develop|design|తయారు|సహాయం/i],
  ['I want to speak directly with Manohar.', /handoff|human|team|connect|manohar|agent|speak|[[]|transfer|contact/i],
]

if (cfg.configured && cfg.is_active && cfg.auto_reply_enabled) {
  console.log('\n--- KB accuracy (fresh session per question) ---')
  for (const [q, expect] of QUESTIONS) {
    try {
      const session = await widgetSession()
      const { lastAi, lastBot } = await sendAndWait(session.sessionToken, q)
      const replyMsg = lastAi || lastBot
      const reply = replyMsg?.content_text || ''
      const aiGenerated = !!lastAi
      const matched = expect.test(reply)
      const row = {
        q,
        aiGenerated,
        matched,
        reply: reply.slice(0, 320),
      }
      report.kbQuestions.push(row)
      if (aiGenerated) report.liveAi = true
      else report.ruleBotFallback = true
      console.log(
        `${aiGenerated ? 'AI' : 'BOT'} ${matched ? 'PASS' : 'WEAK'} ${q.slice(0, 42)} → ${reply.slice(0, 100)}`,
      )
    } catch (err) {
      report.kbQuestions.push({
        q,
        error: err instanceof Error ? err.message : String(err),
      })
      console.log(`ERR ${q} — ${err}`)
    }
  }

  console.log('\n--- Lead qualification ---')
  const leads = [
    {
      name: 'Real estate lead gen',
      lines: [
        'We are a real estate company needing lead generation in Hyderabad.',
        'My name is Kavya Reddy, company Sunrise Estates, email kavya.reddy.synth@example.com phone +919811122233. Budget mid-range, timeline 30 days.',
      ],
    },
    {
      name: 'AI website chatbot',
      lines: [
        'We need an AI chatbot for our business website.',
        'I am Rohan Mehta from BluePeak Retail, rohan.mehta.synth@example.com, +919822233344. Existing site bluepeak.example. Timeline ASAP.',
      ],
    },
    {
      name: 'CRM integration',
      lines: [
        'We need chatbot to CRM integration for our custom CRM.',
        'Name: Anitha Rao, company Apex Tools, anitha.rao.synth@example.com, +919833344455.',
      ],
    },
    {
      name: 'College guest lecture',
      lines: [
        'Our college would like Dani Manohar for a guest lecture on digital marketing.',
        'I am Prof. Suresh Nair, email suresh.nair.synth@example.edu, phone +919844455566, college Greenfield Institute.',
      ],
    },
  ]

  for (const lead of leads) {
    const s = await widgetSession()
    let last = null
    for (let i = 0; i < lead.lines.length; i++) {
      last = await sendAndWait(
        s.sessionToken,
        lead.lines[i],
        i === 0
          ? {
              utm_source: 'demo',
              utm_medium: 'local_site',
              utm_campaign: 'danitha_ai_validation',
              gclid: 'gclid_danitha_demo_001',
              marketing_platform: 'demo',
            }
          : null,
      )
    }
    await new Promise((r) => setTimeout(r, 1200))
    const { data: enq } = await db
      .from('enquiries')
      .select(
        'id, enquiry_number, name, email, phone, requirement, channel, qualification_status, conversation_id, external_crm_ids',
      )
      .eq('account_id', accountId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    report.leadTests.push({
      scenario: lead.name,
      aiGenerated: !!last?.lastAi,
      enquiry: enq,
    })
    console.log(
      `LEAD ${lead.name} → ${enq?.enquiry_number || 'none'} ${enq?.email || ''} ai=${!!last?.lastAi}`,
    )
  }

  console.log('\n--- Human handover ---')
  const hand = await widgetSession()
  await sendAndWait(hand.sessionToken, 'I want details about SEO services.')
  const createdAfter = new Date(Date.now() - 60_000).toISOString()
  const { data: sessRows } = await db
    .from('website_visitor_sessions')
    .select('conversation_id, contact_id, created_at')
    .eq('account_id', accountId)
    .gte('created_at', createdAfter)
    .order('created_at', { ascending: false })
    .limit(5)
  const conversationId = sessRows?.[0]?.conversation_id
  if (conversationId) {
    const pauseRes = await fetch(
      `${BASE}/api/ai/autoreply/${conversationId}`,
      {
        method: 'POST',
        headers: {
          Cookie: auth.cookie,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ paused: true, assign_to_me: true }),
      },
    )
    const pauseBody = await json(pauseRes)

    let agentSend = null
    const sendRes = await fetch(`${BASE}/api/whatsapp/send`, {
      method: 'POST',
      headers: {
        Cookie: auth.cookie,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        conversation_id: conversationId,
        message_type: 'text',
        content_text:
          "Hi — Manohar's team here. Happy to continue this chat personally.",
      }),
    }).catch(() => null)

    if (sendRes) {
      agentSend = { status: sendRes.status, body: await json(sendRes) }
    }

    // Confirm visitor can see the agent message
    const visitorMsgs = await listMessages(hand.sessionToken)
    const sawAgent = visitorMsgs.some(
      (m) =>
        m.sender_type === 'agent' &&
        String(m.content_text || '').includes("Manohar's team"),
    )

    await new Promise((r) => setTimeout(r, 800))
    const afterHuman = await sendAndWait(
      hand.sessionToken,
      'Thanks. Can the AI still reply now?',
    )
    const { data: conv } = await db
      .from('conversations')
      .select('ai_autoreply_disabled, assigned_agent_id')
      .eq('id', conversationId)
      .maybeSingle()

    report.handover = {
      conversationId,
      pauseStatus: pauseRes.status,
      pauseOk: pauseRes.ok,
      agentSendStatus: agentSend?.status ?? null,
      visitorSawAgent: sawAgent,
      aiPaused: !!conv?.ai_autoreply_disabled,
      aiRepliedAfterPause: !!afterHuman.lastAi,
    }
    if (
      conv?.ai_autoreply_disabled &&
      !afterHuman.lastAi &&
      (sawAgent || agentSend?.status === 200)
    ) {
      ok(
        'human_handover',
        'AI paused; agent reply path exercised; no AI after takeover',
      )
    } else if (conv?.ai_autoreply_disabled && !afterHuman.lastAi) {
      ok('human_handover', 'AI paused after takeover (agent send may vary)')
    } else if (conv?.ai_autoreply_disabled && afterHuman.lastAi) {
      fail('human_handover', 'AI still replied after pause flag')
    } else {
      fail(
        'human_handover',
        `pause=${pauseRes.status} disabled=${!!conv?.ai_autoreply_disabled}`,
      )
    }
  } else {
    fail('human_handover', 'could not resolve conversation')
  }

  console.log('\n--- Mock CRM delivery ---')
  const { data: dest } = await db
    .from('crm_destinations')
    .select('*')
    .eq('account_id', accountId)
    .eq('is_active', true)
    .limit(1)
    .maybeSingle()
  const { data: latestEnq } = await db
    .from('enquiries')
    .select('*')
    .eq('account_id', accountId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (dest && latestEnq) {
    const payload = {
      enquiry_number: latestEnq.enquiry_number,
      name: latestEnq.name,
      email: latestEnq.email,
      phone: latestEnq.phone,
      requirement: latestEnq.requirement,
      channel: latestEnq.channel,
      source: 'danitha_validation',
    }
    const idem = `${latestEnq.id}:create:${dest.id}:validation`
    await db.from('crm_delivery_outbox').upsert(
      {
        account_id: accountId,
        destination_id: dest.id,
        enquiry_id: latestEnq.id,
        operation: 'create',
        idempotency_key: idem,
        payload,
        status: 'pending',
        next_attempt_at: new Date().toISOString(),
      },
      { onConflict: 'destination_id,idempotency_key' },
    )
    const crmRes = await fetch(dest.create_url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': idem,
      },
      body: JSON.stringify(payload),
    })
    const crmBody = await json(crmRes)
    if (crmRes.ok) {
      await db
        .from('crm_delivery_outbox')
        .update({
          status: 'delivered',
          external_record_id: crmBody.id || null,
          attempt_count: 1,
        })
        .eq('idempotency_key', idem)
      report.mockCrm = true
      report.crmDelivery = {
        mock: true,
        liveCrm: false,
        enquiry: latestEnq.enquiry_number,
        externalId: crmBody.id,
      }
      ok('mock_crm_delivery', `${latestEnq.enquiry_number} → ${crmBody.id}`)
    } else {
      fail('mock_crm_delivery', `HTTP ${crmRes.status}`)
    }
  } else {
    fail('mock_crm_delivery', 'missing destination or enquiry')
  }
}

const matched = report.kbQuestions.filter((q) => q.matched).length
const aiCount = report.kbQuestions.filter((q) => q.aiGenerated).length
ok(
  'kb_summary',
  `${aiCount}/${report.kbQuestions.length} AI replies, ${matched}/${report.kbQuestions.length} expectation matches`,
)

writeFileSync(
  resolve(process.cwd(), 'DANITHA_VALIDATION.json'),
  JSON.stringify(report, null, 2),
)
console.log('\nDemo URL:', report.demoUrl)
console.log('Wrote DANITHA_VALIDATION.json')
const failed = report.checks.filter((c) => !c.ok)
process.exitCode = failed.length ? 1 : 0
