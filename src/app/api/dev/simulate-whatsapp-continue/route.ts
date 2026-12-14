import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { claimWhatsappContinueRef } from '@/lib/widget/whatsapp-claim'

/**
 * Dev/fixture helper: simulate an inbound WhatsApp message that contains
 * a continue-reference. Not a live Meta integration.
 * Disabled in production unless DANICONNECT_ALLOW_SIMULATION=true.
 */
export async function POST(request: Request) {
  if (
    process.env.NODE_ENV === 'production' &&
    process.env.DANICONNECT_ALLOW_SIMULATION !== 'true'
  ) {
    return NextResponse.json({ error: 'Not available' }, { status: 404 })
  }

  try {
    const { accountId } = await requireRole('admin')
    const body = await request.json()
    const text = typeof body.text === 'string' ? body.text : ''
    const contactId = typeof body.contactId === 'string' ? body.contactId : ''
    const conversationId =
      typeof body.conversationId === 'string' ? body.conversationId : ''

    if (!text || !contactId || !conversationId) {
      return NextResponse.json(
        { error: 'text, contactId, conversationId required' },
        { status: 400 },
      )
    }

    const db = supabaseAdmin()
    // Ensure contact belongs to this account
    const { data: contact } = await db
      .from('contacts')
      .select('id')
      .eq('id', contactId)
      .eq('account_id', accountId)
      .maybeSingle()
    if (!contact) {
      return NextResponse.json({ error: 'Contact not found' }, { status: 404 })
    }

    const outcome = await claimWhatsappContinueRef(db, {
      accountId,
      whatsappConversationId: conversationId,
      whatsappContactId: contactId,
      inboundText: text,
    })

    return NextResponse.json({
      simulated: true,
      liveMeta: false,
      outcome,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
