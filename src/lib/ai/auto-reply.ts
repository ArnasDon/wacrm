import { supabaseAdmin } from '@/lib/supabase/admin'
import { loadAiConfig } from './config'
import { buildConversationContext } from './context'
import { retrieveKnowledge } from './knowledge'
import { generateReply } from './generate'
import { ATTACHMENT_HANDOFF_REVIEW, buildSystemPrompt } from './defaults'
import { entailsCommitment, handoffLabels, protectedHandoff } from './commercial-policy'
import { loadContactMemory, validatedCandidates } from './commercial-memory'
import { logAiUsage } from './usage'
import { messageText, replyKnowledgeQuery } from './query'
import { engineSendText } from '@/lib/flows/meta-send'
import { checkRateLimit, RATE_LIMITS } from '@/lib/rate-limit'
import { sendAccountPush } from '@/lib/push/deliver'
import type { AiUsage } from './types'

interface DispatchArgs {
  accountId: string
  conversationId: string
  contactId: string
  configOwnerUserId: string
  source: { kind: 'message' | 'missed_call'; id: string; activityAt?: string }
  inboundMedia?: { type: 'image' | 'document'; hasCaption: boolean }
}

type HandoffReason = keyof typeof handoffLabels

/**
 * A pause that would end by itself must not outlive a complaint, a medical
 * query or a request for a person: from then on only the team can lift it.
 */
async function protectPausedThread(
  db: ReturnType<typeof supabaseAdmin>, accountId: string, conversationId: string, messageId: string,
) {
  const { data: message } = await db.from('messages').select('content_text')
    .eq('conversation_id', conversationId).eq('message_id', messageId).maybeSingle()
  const reason = protectedHandoff(message?.content_text ?? '')
  if (!reason) return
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

/**
 * Run once for each persisted inbound message or verified callback event.
 * The caller is responsible for the WhatsApp messaging window for missed
 * calls. A database claim deduplicates the event, checks tenant and pause
 * state, and prevents stale model results from taking over a newer turn.
 */
export async function dispatchInboundToAiReply(args: DispatchArgs): Promise<void> {
  const { accountId, conversationId, contactId, configOwnerUserId, inboundMedia, source } = args
  const db = supabaseAdmin()
  let dispatchId: string | undefined
  const activityAt = source.activityAt ?? new Date().toISOString()
  const send = (text: string) => engineSendText({
    accountId, conversationId, contactId, userId: configOwnerUserId, aiGenerated: true, text,
  })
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
  const transfer = async (reason: HandoffReason, target: string | null) => {
    if (!await reserve(true)) return
    try {
      await send('Para continuar con tu consulta, te paso con una persona del equipo.')
    } catch {
      // The inbox handoff still has to take place if Meta refuses the notice.
      console.warn('[ai auto-reply] could not send handoff notice')
    }
    await finish(reason, target)
  }

  try {
    const config = await loadAiConfig(db, accountId)
    if (!config?.autoReplyEnabled) return
    const attachmentReply = inboundMedia?.type === 'image'
      ? config.replyReadImages
      : inboundMedia?.type === 'document' && config.replyReadPdfs
    if (inboundMedia && !inboundMedia.hasCaption && !attachmentReply) return

    if (source.kind === 'message') {
      const { data: autoResponders, error } = await db.from('automations')
        .select('id').eq('account_id', accountId).eq('is_active', true)
        .in('trigger_type', ['new_message_received', 'keyword_match']).limit(1)
      if (error || autoResponders?.length) return
    }

    const { data: claim, error } = await db.rpc('begin_ai_reply', {
      p_account: accountId, p_conversation: conversationId, p_contact: contactId,
      p_kind: source.kind, p_source: source.id, p_activity: activityAt,
    }).maybeSingle<{ dispatch_id: string; decision: 'reply' | 'limit' }>()
    if (error) throw error
    if (!claim) {
      if (source.kind === 'message') await protectPausedThread(db, accountId, conversationId, source.id)
      return
    }
    dispatchId = claim.dispatch_id

    if (source.kind === 'missed_call') {
      if (claim.decision === 'limit') await transfer('reply_limit', config.handoffAgentId)
      else if (await reserve(false)) {
        await send('No pudimos atender tu llamada. Una persona del equipo tiene registrada la devolución. Mientras tanto, puedes escribirnos aquí con tu consulta.')
      }
      return
    }

    const messages = await buildConversationContext(db, conversationId, config.contextMessages, {
      accountId, readImages: config.replyReadImages, readPdfs: config.replyReadPdfs,
    })
    if (!messages.length) return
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
    if (!acctLimit.success) return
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
    const generation = { config, systemPrompt, messages, retryWithoutRejectedAttachments: true }
    let reply = await generateReply(generation)
    recordUsage(reply.usage)
    if (reply.handoff && attachmentReply && !reply.handoffReason) {
      reply = await generateReply({ ...generation, systemPrompt: `${systemPrompt}\n\n${ATTACHMENT_HANDOFF_REVIEW}` })
      recordUsage(reply.usage)
    }

    if (reply.handoff || !reply.text || entailsCommitment(reply.text)) {
      await transfer(reply.handoffReason ?? 'needs_human', config.handoffAgentId)
      return
    }
    if (!await reserve(false)) return
    await send(reply.text)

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
  } catch {
    // Provider or transport failure is recorded without logging chat text
    // or a provider error body. Never resend an ambiguous Meta request.
    console.error('[ai auto-reply] dispatch failed')
    if (dispatchId) {
      await finish('technical', null).catch(() => console.error('[ai auto-reply] could not record technical pause'))
    }
  }
}
