import type { SupabaseClient } from '@supabase/supabase-js'
import { hashToken } from './session-token'

/**
 * Claim a continue-on-WhatsApp opaque reference after an inbound
 * WhatsApp message that contains the reference text.
 *
 * A link click alone must NOT call this — only a received WA message.
 * Expired / missing / already-claimed refs return safe outcomes.
 */
export type ClaimOutcome =
  | { status: 'linked'; websiteConversationId: string; enquiryId?: string | null }
  | { status: 'expired' }
  | { status: 'missing' }
  | { status: 'already_claimed' }
  | { status: 'account_mismatch' }
  | { status: 'error'; message: string }

const REF_RE = /\b(dcwa_[a-f0-9]{36})\b/i

export function extractWhatsappContinueRef(text: string | null | undefined): string | null {
  if (!text) return null
  const m = text.match(REF_RE)
  return m?.[1]?.toLowerCase() ?? null
}

export async function claimWhatsappContinueRef(
  db: SupabaseClient,
  opts: {
    accountId: string
    whatsappConversationId: string
    whatsappContactId: string
    inboundText: string
  },
): Promise<ClaimOutcome> {
  const raw = extractWhatsappContinueRef(opts.inboundText)
  if (!raw) return { status: 'missing' }

  const tokenHash = hashToken(raw)
  const { data: link, error } = await db
    .from('website_whatsapp_links')
    .select('*')
    .eq('token_hash', tokenHash)
    .maybeSingle()

  if (error) return { status: 'error', message: error.message }
  if (!link) return { status: 'missing' }
  if (link.account_id !== opts.accountId) return { status: 'account_mismatch' }
  if (link.claimed_at) return { status: 'already_claimed' }
  if (new Date(link.expires_at).getTime() <= Date.now()) return { status: 'expired' }

  const { data: claimed, error: claimErr } = await db
    .from('website_whatsapp_links')
    .update({
      claimed_at: new Date().toISOString(),
      claimed_contact_id: opts.whatsappContactId,
    })
    .eq('id', link.id)
    .is('claimed_at', null)
    .select('id')
    .maybeSingle()

  if (claimErr) return { status: 'error', message: claimErr.message }
  if (!claimed) return { status: 'already_claimed' }

  // Soft-link: annotate website conversation; do not merge histories
  // blindly. Preserve both conversation rows; attach note on WA contact.
  await db
    .from('conversations')
    .update({
      updated_at: new Date().toISOString(),
    })
    .eq('id', link.conversation_id)
    .eq('account_id', opts.accountId)

  const note = `Linked from website chat (ref ${raw.slice(0, 12)}…). Website conversation ${link.conversation_id}`
  const { data: account } = await db
    .from('accounts')
    .select('owner_user_id')
    .eq('id', opts.accountId)
    .maybeSingle()
  if (account?.owner_user_id) {
    await db.from('contact_notes').insert({
      contact_id: opts.whatsappContactId,
      user_id: account.owner_user_id,
      note_text: note,
    })
  }

  // Point enquiry at both conversations when present
  const { data: enquiry } = await db
    .from('enquiries')
    .select('id')
    .eq('account_id', opts.accountId)
    .eq('conversation_id', link.conversation_id)
    .maybeSingle()

  if (enquiry) {
    await db
      .from('enquiries')
      .update({
        contact_id: opts.whatsappContactId,
        channel: 'whatsapp',
        notes: note,
        updated_at: new Date().toISOString(),
      })
      .eq('id', enquiry.id)
  }

  // System message on website thread
  await db.from('messages').insert({
    conversation_id: link.conversation_id,
    sender_type: 'bot',
    content_type: 'text',
    content_text:
      'Visitor continued on WhatsApp. Histories are preserved; agents can open both threads.',
    status: 'sent',
  })

  return {
    status: 'linked',
    websiteConversationId: link.conversation_id,
    enquiryId: enquiry?.id ?? null,
  }
}
