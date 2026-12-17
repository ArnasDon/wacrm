import { supabaseAdmin } from '@/lib/supabase/admin'
import { loadAiConfig } from './config'
import { buildConversationContext } from './context'
import { retrieveKnowledge } from './knowledge'
import { generateReply } from './generate'
import { ATTACHMENT_HANDOFF_REVIEW, buildSystemPrompt } from './defaults'
import { entailsCommitment, handoffLabels, protectedHandoff, type ProtectedHandoff } from './commercial-policy'
import { loadContactMemory, validatedCandidates } from './commercial-memory'
import { logAiUsage } from './usage'
import { messageText, replyKnowledgeQuery } from './query'
import { engineSendText } from '@/lib/flows/meta-send'
import { checkRateLimit, RATE_LIMITS } from '@/lib/rate-limit'
import { sendAccountPush } from '@/lib/push/deliver'
import { isTransientProviderError } from './providers/shared'
import { findAutoResponder } from './status'
import { AiError, type AiUsage } from './types'

interface DispatchArgs {
  accountId: string
  conversationId: string
  contactId: string
  configOwnerUserId: string
  source: { kind: 'message' | 'missed_call'; id: string; activityAt?: string }
  inboundMedia?: { type: 'image' | 'document'; hasCaption: boolean }
  /** WhatsApp id of the message that started this run, when it is not `source.id`. */
  sourceWamid?: string
}

type HandoffReason = keyof typeof handoffLabels

/**
 * A pause that would end by itself must not outlive a complaint, a medical
 * query or a request for a person: from then on only the team can lift it.
 */
async function protectPausedThread(
  db: ReturnType<typeof supabaseAdmin>, accountId: string, conversationId: string, reason: ProtectedHandoff,
) {
  const { data, error } = await db.from('conversations')
    .update({ ai_pause_reason: reason, ai_handoff_summary: handoffLabels[reason] })
    .eq('id', conversationId).eq('account_id', accountId).eq('ai_autoreply_disabled', true)
    .in('ai_pause_reason', ['reply_limit', 'technical', 'inactive', 'commercial_closed'])
    .select('id, assigned_agent_id').maybeSingle()
  if (error) throw error
  if (data) {
    await sendAccountPush({ accountId, kind: 'transfer', conversationId,
      userIds: data.assigned_agent_id ? [data.assigned_agent_id] : undefined })
  }
}

/** A code for the operator. The original error may quote the customer. */
function failureCode(error: unknown, step: 'prepare' | 'generate' | 'send'): string {
  if (error instanceof AiError) return error.code
  if (step !== 'send') return 'internal_error'
  const message = error instanceof Error ? error.message : ''
  if (/access token|oauth|session has (?:been )?expired/i.test(message)) return 'whatsapp_token'
  if (/not configured/i.test(message)) return 'whatsapp_not_configured'
  // Delivered, but missing from the inbox. It must not be sent again.
  if (/DB insert failed/i.test(message)) return 'sent_not_saved'
  return 'whatsapp_send_failed'
}

const RETRY_DELAY_MS = { min: 400, spread: 1200 }

/**
 * Run once for each persisted inbound message or verified callback event.
 * The caller is responsible for the WhatsApp messaging window for missed
 * calls. A database claim deduplicates the event, checks tenant and pause
 * state, and prevents stale model results from taking over a newer turn.
 *
 * Every exit leaves its outcome in `ai_reply_dispatches`: the bot never stays
 * quiet without a reason that can be looked up.
 */
export async function dispatchInboundToAiReply(args: DispatchArgs): Promise<void> {
  const { accountId, conversationId, contactId, configOwnerUserId, inboundMedia, source } = args
  const db = supabaseAdmin()
  let dispatchId: string | undefined
  let replied = false
  let step: 'prepare' | 'generate' | 'send' = 'prepare'
  const activityAt = source.activityAt ?? new Date().toISOString()
  const send = (text: string) => {
    step = 'send'
    return engineSendText({
      accountId, conversationId, contactId, userId: configOwnerUserId, aiGenerated: true, text,
    })
  }
  const record = async (outcome: string, detail: { reason?: string; errorCode?: string } = {}) => {
    const { error } = dispatchId
      ? await db.from('ai_reply_dispatches').update({
          outcome, reason: detail.reason ?? null, error_code: detail.errorCode ?? null,
          finished_at: new Date().toISOString(),
        }).eq('id', dispatchId)
      : await db.rpc('record_ai_reply_skip', {
          p_account: accountId, p_conversation: conversationId, p_kind: source.kind, p_source: source.id,
          p_activity: activityAt, p_outcome: outcome, p_reason: detail.reason ?? null,
          p_error_code: detail.errorCode ?? null,
        })
    if (error) console.warn('[ai auto-reply] could not record outcome', { accountId, conversationId, outcome, code: error.code })
  }
  const reserve = async (transfer: boolean) => {
    const { data, error } = await db.rpc('reserve_ai_reply', {
      p_account: accountId, p_conversation: conversationId, p_dispatch: dispatchId, p_transfer: transfer,
    })
    if (error) throw error
    return data === true
  }
  const finish = async (reason: HandoffReason, target: string | null) => {
    const { data, error } = await db.rpc('finish_ai_handoff', {
      p_account: accountId, p_conversation: conversationId, p_dispatch: dispatchId,
      p_reason: reason, p_summary: handoffLabels[reason], p_target: target,
    })
    if (error) throw error
    const userIds = (data ?? []) as string[]
    if (userIds.length) await sendAccountPush({ accountId, userIds, kind: 'transfer', conversationId })
  }
  const sendHandoffNotice = async () => {
    try {
      await send('Para continuar con tu consulta, te paso con una persona del equipo.')
    } catch {
      // The inbox handoff still has to take place if Meta refuses the notice.
      console.warn('[ai auto-reply] could not send handoff notice')
    }
  }
  const transfer = async (reason: HandoffReason, target: string | null) => {
    if (!await reserve(true)) return
    await sendHandoffNotice()
    await finish(reason, target)
    await record('transferred', { reason })
  }
  /** The chat is paused first, so no other message can undo the request. */
  const transferRequest = async (reason: ProtectedHandoff, target: string | null) => {
    const { data, error } = await db.rpc('transfer_ai_request', {
      p_account: accountId, p_conversation: conversationId, p_contact: contactId, p_source: source.id,
      p_activity: activityAt, p_reason: reason, p_summary: handoffLabels[reason], p_target: target,
    }).maybeSingle<{ dispatch_id: string; notice: boolean; recipients: string[] }>()
    if (error) throw error
    if (!data) {
      await protectPausedThread(db, accountId, conversationId, reason)
      return
    }
    if (data.notice) await sendHandoffNotice()
    if (data.recipients.length) {
      await sendAccountPush({ accountId, userIds: data.recipients, kind: 'transfer', conversationId })
    }
  }

  try {
    const config = await loadAiConfig(db, accountId)
    if (!config?.autoReplyEnabled) return await record('ai_off')
    const attachmentReply = inboundMedia?.type === 'image'
      ? config.replyReadImages
      : inboundMedia?.type === 'document' && config.replyReadPdfs
    if (inboundMedia && !inboundMedia.hasCaption && !attachmentReply) return await record('attachment_unsupported')

    const wamid = source.kind === 'message' ? args.sourceWamid ?? source.id : undefined
    if (wamid) {
      if (await findAutoResponder(db, accountId)) return await record('automation_active')

      // Judge the message that started this run by its id. Meta's clock and ours
      // differ, so its place in the history says nothing about what is pending.
      if (!inboundMedia || inboundMedia.hasCaption) {
        const { data: message, error: messageError } = await db.from('messages').select('content_text')
          .eq('conversation_id', conversationId).eq('message_id', wamid).limit(1).maybeSingle()
        if (messageError) throw messageError
        const request = protectedHandoff(message?.content_text ?? '')
        if (request) return await transferRequest(request, config.handoffAgentId)
      }
    }

    const { data: claim, error } = await db.rpc('begin_ai_reply', {
      p_account: accountId, p_conversation: conversationId, p_contact: contactId,
      p_kind: source.kind, p_source: source.id, p_activity: activityAt,
    }).maybeSingle<{ dispatch_id: string; decision: 'reply' | 'limit' }>()
    if (error) throw error
    // `begin_ai_reply` recorded why.
    if (!claim) return
    dispatchId = claim.dispatch_id

    if (source.kind === 'missed_call') {
      if (claim.decision === 'limit') await transfer('reply_limit', config.handoffAgentId)
      else if (await reserve(false)) {
        await send('No pudimos atender tu llamada. Una persona del equipo tiene registrada la devolución. Mientras tanto, puedes escribirnos aquí con tu consulta.')
        replied = true
        await record('replied')
      }
      return
    }

    const messages = await buildConversationContext(db, conversationId, config.contextMessages, {
      accountId, readImages: config.replyReadImages, readPdfs: config.replyReadPdfs,
    }, wamid)
    if (!messages.length) return await record('empty_context')
    const latest = messages.findLast((message) => message.role === 'user')
    const latestCustomerText = latest ? messageText(latest.content) : ''
    // Read everything since our last reply: "I want to talk to someone" followed
    // at once by "it's urgent" is still a request for a person.
    const lastReply = messages.findLastIndex((message) => message.role === 'assistant')
    const explicitHandoff = messages.slice(lastReply + 1)
      .map((message) => protectedHandoff(messageText(message.content))).find(Boolean)
    if (explicitHandoff || claim.decision === 'limit') {
      await transfer(explicitHandoff ?? 'reply_limit', config.handoffAgentId)
      return
    }

    const acctLimit = checkRateLimit(`ai-autoreply:${accountId}`, RATE_LIMITS.aiAutoReplyAccount)
    if (!acctLimit.success) return await record('rate_limited')
    const recordUsage = (usage: AiUsage | null) => {
      void logAiUsage(db, { accountId, conversationId, mode: 'auto_reply', provider: config.provider, model: config.model, usage })
    }
    const [knowledge, contactMemory] = await Promise.all([
      retrieveKnowledge(db, accountId, config, replyKnowledgeQuery(messages, config, recordUsage)),
      loadContactMemory(db, accountId, contactId),
    ])
    const systemPrompt = buildSystemPrompt({
      userPrompt: config.systemPrompt, mode: 'auto_reply', knowledge, attachmentReply, contactMemory,
    })
    // Nothing has reached WhatsApp yet, so asking the provider again is safe.
    // Once per message: a customer should not wait for a long outage.
    let retried = false
    const generate = async (request: Parameters<typeof generateReply>[0]) => {
      try {
        return await generateReply(request)
      } catch (error) {
        if (retried || !isTransientProviderError(error)) throw error
        retried = true
        await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS.min + Math.random() * RETRY_DELAY_MS.spread))
        return generateReply(request)
      }
    }
    step = 'generate'
    const generation = { config, systemPrompt, messages, retryWithoutRejectedAttachments: true }
    let reply = await generate(generation)
    recordUsage(reply.usage)
    if (reply.handoff && attachmentReply && !reply.handoffReason) {
      reply = await generate({ ...generation, systemPrompt: `${systemPrompt}\n\n${ATTACHMENT_HANDOFF_REVIEW}` })
      recordUsage(reply.usage)
    }

    if (reply.handoff || !reply.text || entailsCommitment(reply.text)) {
      await transfer(reply.handoffReason ?? 'needs_human', config.handoffAgentId)
      return
    }
    if (!await reserve(false)) return
    await send(reply.text)
    replied = true
    await record('replied')

    // Store only the explicitly stated, allowed facts. Shared proposals
    // contain no extracted personal text and have to be reviewed.
    const facts = validatedCandidates(reply.memoryCandidates ?? [], latestCustomerText)
    const { error: memoryError } = await db.rpc('remember_ai_contact', {
      p_account: accountId, p_contact: contactId, p_message: source.id, p_values: facts, p_activity: activityAt,
    })
    if (memoryError) console.warn('[ai auto-reply] contact memory update failed')
    if (reply.learningOpportunity) {
      const { error: proposalError } = await db.from('ai_learning_proposals').insert({
        account_id: accountId, conversation_id: conversationId, source: reply.learningOpportunity,
        title: reply.learningOpportunity === 'correction' ? 'Corrección detectada' : 'Información comercial pendiente',
        content: '',
      })
      if (proposalError && proposalError.code !== '23505') console.warn('[ai auto-reply] learning proposal failed')
    }
  } catch (error) {
    // Provider or transport failure is recorded without logging chat text
    // or a provider error body. Never resend an ambiguous Meta request.
    const code = failureCode(error, step)
    console.error('[ai auto-reply] dispatch failed', { accountId, conversationId, dispatchId, code })
    if (replied) return
    if (dispatchId) {
      await finish('technical', null).catch(() => console.error('[ai auto-reply] could not record technical pause'))
    }
    await record('failed', { errorCode: code }).catch(() => undefined)
  }
}
