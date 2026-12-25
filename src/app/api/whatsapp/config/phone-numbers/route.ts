import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { listWabaPhoneNumbers } from '@/lib/whatsapp/meta-api'
import { isNumericMetaId } from '@/lib/whatsapp/waba-pairing'
import { explainMetaError, metaErrorPayload } from '@/lib/whatsapp/meta-error-explain'

// Look up sender IDs without changing the saved configuration or subscribing apps.
export async function POST(request: Request) {
  try {
    const { userId } = await requireRole('admin')
    const limit = checkRateLimit(`whatsapp-admin:${userId}`, RATE_LIMITS.whatsappAdmin)
    if (!limit.success) return rateLimitResponse(limit)

    let body: unknown
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
    }
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
    }
    const { waba_id, access_token } = body as Record<string, unknown>
    if (!isNumericMetaId(waba_id) || typeof access_token !== 'string' || !access_token.trim()) {
      return NextResponse.json(
        { error: 'A numeric WhatsApp Business Account ID and an access token are required.' },
        { status: 400 },
      )
    }

    try {
      const numbers = await listWabaPhoneNumbers({ wabaId: waba_id, accessToken: access_token.trim() })
      return NextResponse.json({ numbers })
    } catch (err) {
      const explained = explainMetaError(err, 'waba_phone_numbers', { wabaId: waba_id, phoneNumberId: '' })
      return NextResponse.json(
        { error: explained.summary, meta: metaErrorPayload(explained) },
        { status: explained.httpStatus },
      )
    }
  } catch (err) {
    return toErrorResponse(err)
  }
}
