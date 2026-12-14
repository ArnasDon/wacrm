import type { SupabaseClient } from '@supabase/supabase-js'
import { persistBotMessage } from '@/lib/whatsapp/engine-send'
import type { WebsiteWidget } from './types'

/**
 * Deterministic website chatbot fallback when no AI credentials are
 * configured. Asks suggested questions, prompts for contact details,
 * and never invents pricing/availability.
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

  if (!email && !phone) {
    reply =
      'Happy to help. Please share your name and a phone number or email so our team can follow up.'
  } else if (
    /price|cost|budget|fee|rate/.test(lower) ||
    /available|availability|vacancy|floor plan|floorplan|2bhk|3bhk/.test(lower)
  ) {
    reply =
      'Thanks — I do not invent inventory or pricing. A specialist will share current floor plans and options for your requirements shortly.'
  } else if (/human|agent|person|speak to|talk to/.test(lower)) {
    reply =
      'Understood. I am pausing automated replies so a human agent can take over this chat.'
    await db
      .from('conversations')
      .update({ ai_autoreply_disabled: true })
      .eq('id', conversationId)
  } else if (/visit|tour|appointment|schedule|book/.test(lower)) {
    reply =
      'Noted — please tell us your preferred day/time and we will confirm once an agent reviews availability.'
  } else if (
    !askedSuggested &&
    questions.length > 0 &&
    (botCount ?? 0) < questions.length + 2
  ) {
    const idx = Math.min(questions.length - 1, Math.max(0, (botCount ?? 1) - 1))
    reply = questions[idx]
  } else {
    reply =
      'Thanks for the details. An agent will continue from here if you need anything else.'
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
