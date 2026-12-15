/**
 * Website lead gate: contact identity comes from the widget form
 * (full name + phone + email). Chat replies stay natural and point
 * visitors to that form — never ask them to type contact fields in chat.
 */

export type LeadField = 'name' | 'email' | 'phone' | 'purpose'

export interface LeadFields {
  name?: string | null
  email?: string | null
  phone?: string | null
  purpose?: string | null
}

export interface LeadGateState {
  name: string | null
  email: string | null
  phone: string | null
  purpose: string | null
  /** Full name + phone + email (form complete). */
  identityReady: boolean
  /** Identity + purpose/need. */
  complete: boolean
  missing: LeadField[]
}

function isPlaceholderName(name: string | null): boolean {
  if (!name) return true
  const n = name.trim().toLowerCase()
  return n.length < 2 || n === 'website visitor' || n === 'visitor'
}

export function evaluateLeadGate(fields: LeadFields): LeadGateState {
  const rawName = fields.name?.trim() || null
  const name = isPlaceholderName(rawName) ? null : rawName
  const email = fields.email?.trim() || null
  const phone = fields.phone?.trim() || null
  const purpose = fields.purpose?.trim() || null

  const missing: LeadField[] = []
  if (!name) missing.push('name')
  if (!phone) missing.push('phone')
  if (!email) missing.push('email')
  if (!purpose) missing.push('purpose')

  const phoneOk = !!phone && phone.replace(/\D/g, '').length >= 8
  const emailOk = !!email && email.includes('@')
  const identityReady = !!name && phoneOk && emailOk
  const complete = identityReady && !!purpose

  return { name, email, phone, purpose, identityReady, complete, missing }
}

/** Best-effort purpose from free text (service interest). */
export function extractPurposeFromText(text: string): string | null {
  const trimmed = text.trim()
  if (!trimmed || trimmed.length < 4) return null

  const labeled =
    trimmed.match(
      /(?:purpose|requirement|looking for|interested in|i need|we need|i want|we want)\s*[:\-]?\s*(.+)$/i,
    )?.[1]?.trim() ?? null
  if (labeled && labeled.length >= 3 && labeled.length <= 200) {
    return labeled.replace(/[.,;:!?]+$/, '').trim()
  }

  if (
    /digital marketing|lead generation|website|web\s*app|mobile app|chatbot|whatsapp|automation|crm|training|consulting|seo|google ads|meta ads|guest lecture/i.test(
      trimmed,
    ) &&
    trimmed.length <= 120
  ) {
    return trimmed
  }

  return null
}

/**
 * Short natural acknowledgment when the contact form is still needed.
 * Does not ask the visitor to type name/phone/email in chat.
 */
export function leadGateAsk(
  state: LeadGateState,
  visitorText?: string | null,
): string {
  const topic =
    state.purpose ||
    (visitorText ? extractPurposeFromText(visitorText) : null)

  if (topic) {
    return (
      `Sure — happy to help with ${topic.replace(/\.$/, '')}. ` +
      'Please fill in the short form below with your full name, phone number, and email, ' +
      'and we will continue with the next steps.'
    )
  }

  return (
    'Sure — happy to help. Please fill in the short form below with your full name, ' +
    'phone number, and email, and we will continue with the next steps.'
  )
}

export function leadGatePromptBlock(state: LeadGateState): string {
  const known = [
    state.name ? `name=${state.name}` : null,
    state.phone ? `phone=${state.phone}` : null,
    state.email ? `email=${state.email}` : null,
    state.purpose ? `purpose=${state.purpose}` : null,
  ]
    .filter(Boolean)
    .join('; ')

  if (!state.identityReady) {
    return [
      'LEAD GATE (website chat) — contact form pending:',
      'The visitor has NOT submitted the on-chat contact form yet (need full name AND phone AND email).',
      known ? `Already known: ${known}.` : 'No contact details yet.',
      'Reply with ONE short, natural acknowledgment of their request/topic.',
      'Then tell them to fill the short form below (full name, phone number, email) so you can continue with next steps.',
      'Do NOT ask them to type name, phone, or email as a chat message.',
      'Do NOT give a full service deep-dive, quote, pricing breakdown, or long FAQ until the form is submitted.',
    ].join(' ')
  }

  const lines = [
    'LEAD GATE (website chat) — contact form complete:',
    `You may address the customer as "${state.name}" when natural — do not start every reply with their name.`,
    known ? `Known fields: ${known}.` : '',
    'Continue from their earlier request in this conversation — do NOT restart with “How can I help you today?” or any fresh greeting.',
    'Do NOT open with Thanks, Thank you, or Welcome back — the form acknowledgment was already sent. Go straight to the next useful sentence (answer or 1–2 clarifying questions).',
  ]
  if (!state.complete) {
    lines.push(
      'Purpose/need is still light — infer it from their earlier messages if present, then ask one short clarifying question.',
    )
  } else {
    lines.push(
      'Answer helpfully on their stated purpose and move to next steps (options, scope questions, WhatsApp/handoff when useful).',
    )
  }
  return lines.filter(Boolean).join(' ')
}

/**
 * After the contact form is submitted, continue from the visitor’s
 * original ask instead of resetting the conversation.
 */
export function leadGateContinueAfterForm(
  name: string,
  purpose: string | null,
  lastCustomerText?: string | null,
  opts?: { returned?: boolean },
): string {
  const first = lastCustomerText?.trim() || null
  const topic =
    purpose?.trim() ||
    (first ? extractPurposeFromText(first) : null) ||
    null
  const hay = `${topic || ''} ${first || ''}`.toLowerCase()
  const thanks = opts?.returned
    ? `Welcome back, ${name}.`
    : `Thanks, ${name}.`
  const prefix = opts?.returned
    ? `${thanks} We matched your earlier lead record`
    : `${thanks} Got your details`

  if (/website|web\s*site|web\s*design|redesign|landing page/.test(hay)) {
    return (
      `${prefix} — continuing on your website request. ` +
      'Is this a new website or a redesign of an existing one, and what is the main purpose of the site ' +
      '(leads, sales, portfolio, booking, or something else)?'
    )
  }

  if (/chatbot|whatsapp|automation|ai bot/.test(hay)) {
    return (
      `${prefix} — continuing on your chatbot / automation request. ` +
      'Who should it talk to (customers or leads), and do you need WhatsApp, website chat, or both?'
    )
  }

  if (/digital marketing|seo|google ads|meta ads|lead generation/.test(hay)) {
    return (
      `${prefix} — continuing on your marketing request. ` +
      'Which channels matter most right now (Google, Meta, SEO, or WhatsApp), and what is the main goal (leads, sales, or awareness)?'
    )
  }

  if (/crm|software|custom app|mobile app|web app/.test(hay)) {
    return (
      `${prefix} — continuing on your software request. ` +
      'What should the system handle first, and do you already use any tools we should connect to?'
    )
  }

  if (topic || first) {
    const label = (topic || first!).replace(/\s+/g, ' ').slice(0, 100)
    return (
      `${prefix} — picking up from your earlier note about “${label}”. ` +
      'Could you share a bit more detail so we can outline the next steps?'
    )
  }

  return opts?.returned
    ? `${thanks} We found your earlier lead record. What would you like help with on this visit?`
    : `${thanks} Your details are saved. What would you like help with next?`
}
