import { NextResponse } from 'next/server'
import { randomUUID } from 'node:crypto'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'

const ALLOWED = ['pending', 'in_progress', 'awaiting_documents', 'completed', 'rejected'] as const
type ServiceStatus = typeof ALLOWED[number]

const LABELS: Record<ServiceStatus, string> = {
  pending: 'Pending',
  in_progress: 'In progress',
  awaiting_documents: 'Awaiting documents',
  completed: 'Completed',
  rejected: 'Rejected',
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { accountId, userId } = await requireRole('agent')
    const { id } = await context.params
    const body = await request.json().catch(() => null)
    const status = body?.status as ServiceStatus
    if (!ALLOWED.includes(status)) {
      return NextResponse.json({ error: 'Invalid service status.' }, { status: 400 })
    }

    const db = supabaseAdmin()
    const { data: current, error: readError } = await db
      .from('service_requests')
      .select('id,reference_id,applicant_name,phone,service_type,status,conversation_id,whatsapp_phone_number_id')
      .eq('id', id)
      .eq('account_id', accountId)
      .maybeSingle()
    if (readError) throw readError
    if (!current) return NextResponse.json({ error: 'Service request not found.' }, { status: 404 })

    const { error: updateError } = await db
      .from('service_requests')
      .update({ status, updated_at: new Date().toISOString() })
      .eq('id', id)
      .eq('account_id', accountId)
    if (updateError) throw updateError

    let notificationSent = false
    let notificationError: string | null = null
    if (current.phone && current.conversation_id && current.whatsapp_phone_number_id) {
      const message = 'JANSEVA AI update\nApplication: ' + current.reference_id +
        '\nService: ' + current.service_type.replace(/_/g, ' ') +
        '\nApplicant: ' + current.applicant_name +
        '\nNew status: ' + LABELS[status] +
        (status === 'completed'
          ? '\nPlease contact your CSC operator for collection or next steps.'
          : status === 'awaiting_documents'
            ? '\nPlease check with your CSC operator for the pending documents.'
            : '')
      const apiKey = process.env.ENGAGE_API_KEY
      if (!apiKey) {
        notificationError = 'WhatsApp API is not configured.'
      } else {
        try {
          const idempotencyKey = 'janseva-status-' + id + '-' + status + '-' + randomUUID()
          const response = await fetch('https://engage.shwastik.com/v1/messages', {
            method: 'POST',
            headers: {
              Authorization: 'Bearer ' + apiKey,
              'Content-Type': 'application/json',
              'Idempotency-Key': idempotencyKey,
            },
            body: JSON.stringify({
              to: current.phone.replace(/^\+/, ''),
              phone_number_id: current.whatsapp_phone_number_id,
              type: 'text',
              text: { body: message },
            }),
            signal: AbortSignal.timeout(15000),
            cache: 'no-store',
          })
          const payload = await response.json().catch(() => ({}))
          if (!response.ok || typeof payload?.id !== 'string') {
            notificationError = String(payload?.error?.message ?? payload?.message ?? 'WhatsApp notification failed').slice(0, 300)
          } else {
            const { error: messageError } = await db.from('messages').upsert({
              conversation_id: current.conversation_id,
              sender_type: 'agent',
              sender_id: userId,
              content_type: 'text',
              content_text: message,
              message_id: payload.id,
              status: 'sending',
              ai_generated: false,
            }, { onConflict: 'conversation_id,message_id', ignoreDuplicates: true })
            if (messageError) notificationError = 'Status saved, but the notification record could not be saved.'
            else notificationSent = true
          }
        } catch (error) {
          notificationError = error instanceof Error ? error.message.slice(0, 300) : 'WhatsApp notification failed.'
        }
      }
    }

    return NextResponse.json({ success: true, notificationSent, notificationError })
  } catch (error) {
    return toErrorResponse(error)
  }
}
