import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { sendContactCard } from '@/lib/whatsapp/meta-api'
import { decrypt } from '@/lib/whatsapp/encryption'
import { resolveContactSendTarget } from '@/lib/whatsapp/wa-identity'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { isUuid } from '@/lib/api/v1/pagination'

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, accountId, userId } = await requireRole('agent')
    const limit = checkRateLimit(`send:${userId}`, RATE_LIMITS.send)
    if (!limit.success) return rateLimitResponse(limit)

    const { id } = await params
    const body = await request.json().catch(() => null)
    const name = typeof body?.name === 'string' ? body.name.trim().slice(0, 100) : ''
    const digits = typeof body?.phone === 'string' ? body.phone.replace(/\D/g, '') : ''
    if (!isUuid(id) || !name || digits.length < 8 || digits.length > 15) {
      return NextResponse.json({ error: 'Enter a name and a number with country code' }, { status: 400 })
    }

    // Caller's client: row-level security hides other agents' chats.
    const { data: conv } = await supabase
      .from('conversations').select('id, contact:contacts(*)').eq('id', id).eq('account_id', accountId).maybeSingle()
    if (!conv) return NextResponse.json({ error: 'Conversation not found' }, { status: 404 })
    const target = resolveContactSendTarget(Array.isArray(conv.contact) ? conv.contact[0] : conv.contact)
    if (!target) return NextResponse.json({ error: 'Contact has no WhatsApp number' }, { status: 400 })

    const { data: config } = await supabase
      .from('whatsapp_config').select('phone_number_id, access_token').eq('account_id', accountId).single()
    if (!config) return NextResponse.json({ error: 'WhatsApp not configured' }, { status: 400 })

    const phone = `+${digits}`
    let messageId: string
    try {
      ;({ messageId } = await sendContactCard({
        phoneNumberId: config.phone_number_id,
        accessToken: decrypt(config.access_token),
        to: target.target,
        name,
        phone,
      }))
    } catch (err) {
      return NextResponse.json({ error: err instanceof Error ? err.message : 'Send failed' }, { status: 502 })
    }

    const text = `👤 ${name}\n${phone}`
    const now = new Date().toISOString()
    const { error } = await supabaseAdmin().from('messages').insert({
      conversation_id: id, sender_type: 'agent', sender_id: userId,
      content_type: 'text', content_text: text, message_id: messageId, status: 'sent',
    })
    if (error) return NextResponse.json({ error: `Sent, but not saved: ${error.message}` }, { status: 500 })
    await supabaseAdmin().from('conversations')
      .update({ last_message_text: text, last_message_at: now, updated_at: now }).eq('id', id)
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
