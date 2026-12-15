import type { SupabaseClient } from '@supabase/supabase-js'
import { persistBotMessage } from '@/lib/whatsapp/engine-send'
import {
  evaluateLeadGate,
  extractPurposeFromText,
  leadGateAsk,
  leadGateContinueAfterForm,
} from './lead-gate'
import type { WebsiteWidget } from './types'

/**
 * Deterministic website chatbot fallback when no AI credentials are
 * configured. Natural ack → contact form (name/phone/email) → next steps.
 */
export async function dispatchWebsiteRuleBot(opts: {
  db: SupabaseClient
  accountId: string
  conversationId: string
  contactId: string
  widget: WebsiteWidget
  visitorText: string
  extracted: { name?: string; email?: string; phone?: string }
}): Promise<boolean> {
  const { db, accountId, conversationId, widget, visitorText, extracted } =
    opts

  const { data: conv } = await db
    .from('conversations')
    .select('assigned_agent_id, ai_autoreply_disabled, ai_reply_count')
    .eq('id', conversationId)
    .maybeSingle()
  if (!conv) return false
  if (conv.assigned_agent_id || conv.ai_autoreply_disabled) return false
  if ((conv.ai_reply_count ?? 0) >= 12) return false

  const { data: contact } = await db
    .from('contacts')
    .select('id, name, email, phone')
    .eq('id', opts.contactId)
    .maybeSingle()

  const name = extracted.name || contact?.name || null
  const email = extracted.email || contact?.email || null
  const phone = extracted.phone || (contact?.phone ? contact.phone : null)

  // Persist contact updates when we learned something.
  if (extracted.name || extracted.email || extracted.phone) {
    const patch: Record<string, unknown> = {}
    if (extracted.name) patch.name = extracted.name
    if (extracted.email) patch.email = extracted.email
    if (extracted.phone) patch.phone = extracted.phone
    await db.from('contacts').update(patch).eq('id', opts.contactId)
  }

  const { data: enquiry } = await db
    .from('enquiries')
    .select('id, requirement, project_or_product')
    .eq('account_id', accountId)
    .eq('conversation_id', conversationId)
    .maybeSingle()

  const purposeFromText = extractPurposeFromText(visitorText)
  const purpose =
    enquiry?.project_or_product ||
    purposeFromText ||
    enquiry?.requirement ||
    null

  if (enquiry?.id && purposeFromText && !enquiry.project_or_product) {
    await db
      .from('enquiries')
      .update({
        project_or_product: purposeFromText.slice(0, 200),
        updated_at: new Date().toISOString(),
      })
      .eq('id', enquiry.id)
  }

  const gate = evaluateLeadGate({ name, email, phone, purpose })
  const questions = (widget.suggested_questions ?? []).filter(Boolean)
  const { count: botCount } = await db
    .from('messages')
    .select('id', { count: 'exact', head: true })
    .eq('conversation_id', conversationId)
    .eq('sender_type', 'bot')

  let reply: string | null = null
  const lower = visitorText.toLowerCase()
  const askedSuggested = questions.some(
    (q) => q && lower.includes(q.toLowerCase().slice(0, 24)),
  )

  if (!gate.identityReady) {
    reply = leadGateAsk(gate, visitorText)
  } else if (!gate.complete && !purposeFromText && !purpose) {
    reply =
      'What do you need help with next — website, chatbot, digital marketing, CRM, training, or something else?'
  } else if (!gate.complete) {
    // Identity ready and they already stated a need — continue that thread.
    // leadGateContinueAfterForm includes the one-time thanks after form submit.
    reply = leadGateContinueAfterForm(
      gate.name || 'there',
      purpose || purposeFromText,
      visitorText,
    )
  } else if (
    /price|cost|budget|fee|rate|timeline|days|weeks|how long|enni rojulu/.test(
      lower,
    )
  ) {
    reply =
      'Timelines and pricing depend on requirements and scope. ' +
      'A human specialist can give a proper estimate after reviewing your brief. ' +
      'Could you share a bit more about the features you need?'
  } else if (/human|agent|person|speak to|talk to|manohar/.test(lower)) {
    reply =
      'Understood — I am connecting you with our team so a specialist can continue. You can keep typing here meanwhile.'
    const handoffPatch: Record<string, unknown> = {
      ai_autoreply_disabled: true,
      ai_handoff_summary: `Website visitor asked for a human. Last message: “${visitorText.trim().slice(0, 160)}”`,
    }
    await db.from('conversations').update(handoffPatch).eq('id', conversationId)

    // Prefer configured AI handoff agent — never overwrite an existing assignee.
    const { data: aiRow } = await db
      .from('ai_configs')
      .select('handoff_agent_id')
      .eq('account_id', accountId)
      .maybeSingle()
    if (aiRow?.handoff_agent_id) {
      await db
        .from('conversations')
        .update({ assigned_agent_id: aiRow.handoff_agent_id })
        .eq('id', conversationId)
        .is('assigned_agent_id', null)
    }
  } else if (
    !askedSuggested &&
    questions.length > 0 &&
    (botCount ?? 0) < questions.length + 2
  ) {
    const idx = Math.min(questions.length - 1, Math.max(0, (botCount ?? 1) - 1))
    reply = questions[idx]
  } else {
    reply = `How else can we help with ${gate.purpose || 'your requirement'}?`
  }

  if (!reply) return false

  const messageId = `web_rule_${crypto.randomUUID()}`
  await persistBotMessage(db, {
    accountId,
    conversationId,
    row: {
      content_type: 'text',
      content_text: reply,
      message_id: messageId,
      status: 'sent',
      ai_generated: false,
    },
    lastMessageText: reply,
  })

  await db
    .from('conversations')
    .update({
      ai_reply_count: (conv.ai_reply_count ?? 0) + 1,
      last_reply_at: new Date().toISOString(),
    })
    .eq('id', conversationId)

  return true
}
