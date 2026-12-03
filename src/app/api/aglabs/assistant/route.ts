// AG LABS: the assistant (#38). Answers questions about the CRM and the
// account's data, and proposes cards (quick replies, templates,
// automations, flows, notes, stage moves, contacts, deals). It never writes here: cards go
// through /api/aglabs/assistant/apply. With autonomy on (#47) the client
// applies notes and stage moves right away, and they can be undone.
import { NextResponse } from 'next/server'
import {
  ForbiddenError,
  UnauthorizedError,
  requireRole,
  toErrorResponse,
} from '@/lib/auth/account'
import { AiKeyUnreadableError, loadAiConfig } from '@/lib/ai/config'
import { aiRequestTimeoutMs } from '@/lib/ai/defaults'
import { generateAnthropic } from '@/lib/ai/providers/anthropic'
import { generateOpenAi } from '@/lib/ai/providers/openai'
import { generateOpenAiCompatible } from '@/lib/ai/providers/openai-compatible'
import { generateChatGpt } from '@/aglabs/ai/chatgpt-store'
import { replyDeltas, streamAnthropic, streamOpenAi, type OnDelta } from '@/aglabs/ai/stream'
import { AiError, type AiConfig, type ProviderResult } from '@/lib/ai/types'
import { logAiUsage } from '@/lib/ai/usage'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { CRM_GUIDE } from '@/aglabs/assistant/guide'
import { PROTOCOL_PROMPT, parseAnswer, type ChatTurn } from '@/aglabs/assistant/protocol'
import { parseOperation } from '@/aglabs/assistant/operator-intent'
import { prepareOperation } from '@/aglabs/assistant/operator-server'
import { normalizeLook } from '@/aglabs/assistant/look'
import { insightTargets, insightsForPrompt, type InsightTargets } from '@/aglabs/sales/insights'
import { loadInsightsCached } from '@/aglabs/sales/load'
import { loadFocus, type Focus } from '@/aglabs/sales/focus'
import { lookupContacts, lookupForPrompt, lookupTerms, type FoundContact } from '@/aglabs/assistant/lookup'
import type { SupabaseClient } from '@supabase/supabase-js'

const MAX_TURNS = 16
const MAX_TURN_CHARS = 4000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function parseFocus(body: unknown): string | null {
  const id = (body as { focus?: { conversationId?: unknown } } | null)?.focus?.conversationId
  return typeof id === 'string' && UUID.test(id) ? id : null
}

const GOAL_LABELS: Record<string, string> = {
  duvidas: 'tirar dúvidas',
  agendar: 'agendar horários',
  vender: 'orçamentos e vendas',
  suporte: 'pós-venda e suporte',
  organizar: 'só organizar as conversas',
}

function parseTurns(body: unknown): ChatTurn[] | null {
  const raw = (body as { messages?: unknown })?.messages
  if (!Array.isArray(raw)) return null
  const turns = raw
    .filter(
      (m): m is ChatTurn =>
        !!m &&
        (m.role === 'user' || m.role === 'assistant') &&
        typeof m.content === 'string' &&
        m.content.trim().length > 0,
    )
    .slice(-MAX_TURNS)
    .map((m) => ({ role: m.role, content: m.content.slice(0, MAX_TURN_CHARS) }))
  // Providers want the conversation to start with the user.
  while (turns.length && turns[0].role !== 'user') turns.shift()
  if (!turns.length || turns[turns.length - 1].role !== 'user') return null
  return turns
}

async function accountSnapshot(db: SupabaseClient, accountId: string): Promise<{ text: string; autonomy: boolean }> {
  const [account, assistant, wa, contacts, open, automations, quickReplies, templates, tags] =
    await Promise.all([
      db.from('accounts').select('name').eq('id', accountId).maybeSingle(),
      db
        .from('aglabs_assistant')
        .select('name, shape, eyes, color, business_summary, goals, autonomy')
        .eq('account_id', accountId)
        .maybeSingle(),
      db.from('whatsapp_config').select('provider, status').eq('account_id', accountId).maybeSingle(),
      db.from('contacts').select('id', { count: 'exact', head: true }).eq('account_id', accountId),
      db
        .from('conversations')
        .select('id', { count: 'exact', head: true })
        .eq('account_id', accountId)
        .eq('status', 'open'),
      db
        .from('automations')
        .select('name, is_active, trigger_type')
        .eq('account_id', accountId)
        .order('created_at', { ascending: false })
        .limit(30),
      db.from('quick_replies').select('title').eq('account_id', accountId).limit(30),
      db.from('message_templates').select('name, status').eq('account_id', accountId).limit(30),
      db.from('tags').select('name').eq('account_id', accountId).limit(50),
    ])

  const look = normalizeLook(assistant.data)
  const goals = ((assistant.data?.goals as string[] | null) ?? [])
    .map((g) => GOAL_LABELS[g] ?? g)
    .join(', ')
  const provider = wa.data?.provider === 'evolution' ? 'QR Code (Evolution)' : wa.data ? 'API oficial da Meta' : null
  const list = (rows: { name?: string; title?: string }[] | null, fmt?: (r: Record<string, unknown>) => string) =>
    rows && rows.length
      ? rows.map((r) => (fmt ? fmt(r as Record<string, unknown>) : (r.name ?? r.title))).join('; ')
      : 'nenhum'

  const text = [
    `## Você`,
    `Seu nome é ${look.name}. Você é o assistente interno do CRM desta empresa.`,
    ``,
    `## A empresa`,
    `- Nome: ${account.data?.name ?? 'não informado'}`,
    `- O que faz: ${(assistant.data?.business_summary as string | null) || 'não informado'}`,
    `- O que quer da IA no atendimento: ${goals || 'não informado'}`,
    `- WhatsApp: ${provider ? `${provider}, ${wa.data?.status === 'connected' ? 'conectado' : 'desconectado'}` : 'não conectado'}`,
    `- Contatos: ${contacts.count ?? 'desconhecido'}; conversas abertas: ${open.count ?? 'desconhecido'}`,
    `- Automações: ${list(automations.data, (r) => `${r.name} (${r.is_active ? 'ligada' : 'desligada'})`)}`,
    `- Respostas rápidas: ${list(quickReplies.data)}`,
    `- Modelos de mensagem: ${list(templates.data)}`,
    `- Etiquetas: ${list(tags.data)}`,
  ].join('\n')
  // No row yet: autonomy is the default (9016). A failed read never
  // counts as on, so Tom asks for a click instead.
  const autonomy = !assistant.error && (assistant.data as { autonomy?: string } | null)?.autonomy !== 'ask'
  return { text, autonomy }
}

/** With `stream`, the reply text goes out as it is written; providers
 *  without a streamed version (OpenAI-compatible) answer all at once. */
async function callModel(
  config: AiConfig,
  systemPrompt: string,
  messages: ChatTurn[],
  stream?: { onDelta: OnDelta; signal: AbortSignal },
) {
  const args = {
    apiKey: config.apiKey,
    model: config.model,
    systemPrompt,
    messages,
    timeoutMs: aiRequestTimeoutMs(),
    baseUrl: config.baseUrl,
    // OpenAI-compatible answers all at once, but Parar still cancels it.
    signal: stream?.signal,
  }
  if (stream) {
    const onText = replyDeltas(stream.onDelta)
    if (config.provider === 'openai') return streamOpenAi(args, onText, stream.signal)
    if (config.provider === 'anthropic') return streamAnthropic(args, onText, stream.signal)
    if (config.provider === 'chatgpt') return generateChatGpt(args, { onText, signal: stream.signal })
  }
  switch (config.provider) {
    case 'openai':
      return generateOpenAi(args)
    case 'openai_compatible':
      return generateOpenAiCompatible(args)
    case 'anthropic':
      return generateAnthropic(args)
    case 'chatgpt':
      return generateChatGpt(args)
    default:
      throw new AiError(`Unsupported AI provider: ${config.provider}`, {
        code: 'unsupported_provider',
        status: 400,
      })
  }
}

export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId, role } = await requireRole('viewer')

    const userLimit = checkRateLimit(`aglabs-assistant:${userId}`, RATE_LIMITS.aiDraft)
    if (!userLimit.success) return rateLimitResponse(userLimit)
    const accountLimit = checkRateLimit(`aglabs-assistant-account:${accountId}`, RATE_LIMITS.aiDraftAccount)
    if (!accountLimit.success) return rateLimitResponse(accountLimit)

    const body = await request.json().catch(() => null)
    const turns = parseTurns(body)
    if (!turns) return NextResponse.json({ error: 'invalid_messages' }, { status: 400 })

    const operation = parseOperation(turns[turns.length - 1].content)
    if (operation) {
      const proposal = await prepareOperation({ supabase, accountId, userId, role }, operation, turns, async (instruction) => {
        try {
          const config = await loadAiConfig(supabase, accountId, { requireActive: false })
          if (!config) return ''
          // No customer text enters the drafting call. The person reviews the draft.
          const draft = await callModel(config, 'Escreva somente o texto de uma mensagem curta de WhatsApp em português do Brasil a partir do pedido. Não invente dados. Não inclua explicações, destinatários nem JSON.', [{ role: 'user', content: instruction }])
          await logAiUsage(supabaseAdmin(), { accountId, conversationId: null, mode: 'draft', provider: config.provider, model: config.model, usage: draft.usage }).catch(() => {})
          return draft.text
        } catch {
          return ''
        }
      })
      return NextResponse.json(proposal, { headers: { 'Cache-Control': 'no-store' } })
    }

    let config: AiConfig | null
    try {
      config = await loadAiConfig(supabase, accountId, { requireActive: false })
    } catch (err) {
      if (err instanceof AiKeyUnreadableError) {
        return NextResponse.json({ error: 'ai_key_unreadable' }, { status: 409 })
      }
      throw err
    }
    if (!config) return NextResponse.json({ error: 'ai_not_configured' }, { status: 409 })

    // The commercial facts and the conversation in focus are extras: the
    // assistant still answers if they fail.
    const focusId = parseFocus(body)
    const terms = lookupTerms(turns)
    const [snapshot, insights, focus, found] = await Promise.all([
      accountSnapshot(supabase, accountId),
      loadInsightsCached(supabase, accountId).catch((err) => {
        console.error('[aglabs/assistant] insights failed', err)
        return null
      }),
      focusId
        ? loadFocus(supabase, accountId, focusId).catch((err): Focus | null => {
            console.error('[aglabs/assistant] focus failed', err)
            return null
          })
        : Promise.resolve(null),
      lookupContacts(supabase, accountId, terms).catch((err): FoundContact[] => {
        console.error('[aglabs/assistant] contact lookup failed', err)
        return []
      }),
    ])
    // Drafts and notes may only target conversations and contacts the
    // model was shown, so it cannot point a card at someone else.
    const targets: InsightTargets = insights
      ? insightTargets(insights)
      : { conversations: new Set<string>(), contacts: new Set<string>(), deals: new Map(), stages: new Set<string>() }
    if (focus) {
      targets.conversations.add(focus.conversationId)
      if (focus.contactId) targets.contacts.add(focus.contactId)
    }
    // Contacts the person named: Tom may note, edit, open deals and draft for them.
    const stagesOf = new Map<string, Set<string>>()
    for (const p of insights?.pipelines ?? []) stagesOf.set(p.id, new Set(p.stages.map((x) => x.id)))
    for (const c of found) {
      targets.contacts.add(c.id)
      if (c.conversationId) targets.conversations.add(c.conversationId)
      for (const d of c.deals) {
        const allowed = stagesOf.get(d.pipelineId)
        if (allowed) targets.deals.set(d.id, allowed)
      }
    }
    const extras = [
      insights ? insightsForPrompt(insights) : '',
      focus?.prompt ?? '',
      lookupForPrompt(found, terms),
    ]
      .filter(Boolean)
      .join('\n\n')
    const roleNote =
      role === 'viewer'
        ? '\n\nA pessoa tem acesso só de leitura: não proponha ações, só explique e ofereça abrir telas.'
        : role === 'agent'
          ? '\n\nA pessoa é atendente: modelos de mensagem só podem ser criados por administradores; não proponha "template".'
          : ''
    const autonomy = snapshot.autonomy && role !== 'viewer'
    const autonomyNote = autonomy
      ? '\n\nAutonomia ligada: notas ("note"), mudanças de etapa ("stage"), contatos ("contact", "contact_edit") e negócios novos ("deal") são aplicados na hora, e a pessoa pode desfazer. Inclua esses cartões só quando for fazer agora, e diga o que fez ("anotei", "movi", "salvei", "abri"). Se preferir perguntar antes, pergunte sem incluir o cartão. As demais continuam esperando confirmação.'
      : ''
    const systemPrompt = `${snapshot.text}${extras ? `\n\n${extras}` : ''}\n\n${CRM_GUIDE}\n\n${PROTOCOL_PROMPT}${roleNote}${autonomyNote}\n\nHoje é ${new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })}.`

    const ai = config
    /** Logs usage and keeps only the cards this person may get. */
    const finish = async (result: ProviderResult) => {
      // Best effort, like /api/ai/draft: the answer was already paid for.
      try {
        await logAiUsage(supabaseAdmin(), {
          accountId,
          conversationId: null,
          mode: 'draft',
          provider: ai.provider,
          model: ai.model,
          usage: result.usage,
        })
      } catch (err) {
        console.error('[aglabs/assistant] usage logging failed', err)
      }

      const answer = parseAnswer(result.text)
      // A deal for a new contact must follow that contact's card.
      const savedPhones = new Set<string>()
      const actions = answer.actions.filter((a) => {
        if (role === 'viewer') return a.kind === 'open'
        if (a.kind === 'message_draft') return targets.conversations.has(a.conversationId)
        if (a.kind === 'note') return targets.contacts.has(a.contactId)
        if (a.kind === 'stage') return targets.deals.get(a.dealId)?.has(a.stageId) ?? false
        if (a.kind === 'contact') {
          savedPhones.add(a.phone)
          return true
        }
        if (a.kind === 'contact_edit') return targets.contacts.has(a.contactId)
        if (a.kind === 'deal') {
          const contactOk = a.contactId ? targets.contacts.has(a.contactId) : savedPhones.has(a.contactPhone)
          return contactOk && targets.stages.has(a.stageId)
        }
        if (role === 'agent') return a.kind !== 'template'
        return true
      })
      return { reply: answer.reply || 'Pronto.', actions, autonomy }
    }

    if (body?.stream !== true) {
      const result = await callModel(ai, systemPrompt, turns)
      return NextResponse.json(await finish(result), { headers: { 'Cache-Control': 'no-store' } })
    }

    // Streamed: one JSON object per line. {"t":"d","v":"..."} carries more
    // reply text; {"t":"done", reply, actions, autonomy} is the checked
    // answer, the same object the non-streamed call returns; {"t":"error"}
    // ends a failed one. Stopping in the browser stops the model call.
    const encoder = new TextEncoder()
    const stopped = new AbortController()
    request.signal.addEventListener('abort', () => stopped.abort(), { once: true })
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const write = (event: Record<string, unknown>) => {
          if (stopped.signal.aborted) return
          try {
            controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`))
          } catch {
            stopped.abort()
          }
        }
        try {
          const result = await callModel(ai, systemPrompt, turns, {
            onDelta: (v) => write({ t: 'd', v }),
            signal: stopped.signal,
          })
          write({ t: 'done', ...(await finish(result)) })
        } catch (err) {
          if (!stopped.signal.aborted) {
            if (err instanceof AiError) console.error('[aglabs/assistant] provider error', err.code, err.message)
            else console.error('[aglabs/assistant] failed', err)
            write({ t: 'error', error: err instanceof AiError ? 'ai_failed' : 'assistant_failed' })
          }
        } finally {
          try {
            controller.close()
          } catch {
            // already closed: the browser left
          }
        }
      },
      cancel() {
        stopped.abort()
      },
    })
    return new Response(stream, {
      headers: {
        'Content-Type': 'application/x-ndjson; charset=utf-8',
        'Cache-Control': 'no-store, no-transform',
        'X-Accel-Buffering': 'no',
      },
    })
  } catch (err) {
    if (err instanceof UnauthorizedError || err instanceof ForbiddenError) {
      return toErrorResponse(err)
    }
    if (err instanceof AiError) {
      console.error('[aglabs/assistant] provider error', err.code, err.message)
      return NextResponse.json({ error: 'ai_failed', code: err.code }, { status: 502 })
    }
    console.error('[aglabs/assistant] failed', err)
    return NextResponse.json({ error: 'assistant_failed' }, { status: 500 })
  }
}
