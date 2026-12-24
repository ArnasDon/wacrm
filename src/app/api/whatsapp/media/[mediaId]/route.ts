import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { getWhatsappConfig } from '@/lib/db/repositories/whatsapp.repo'
import { getMediaUrl, openMediaStream } from '@/lib/whatsapp/meta-api'
import { decrypt } from '@/lib/whatsapp/encryption'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { getT } from '@/lib/i18n/translate'
import { mediaProxyHeaders } from '@/lib/media/proxy-response-headers'
import { isMetaMediaId } from '@/lib/whatsapp/meta-media-url'

const t = getT('Api')

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ mediaId: string }> },
) {
  try {
    const { mediaId } = await params

    if (!mediaId || !isMetaMediaId(mediaId)) {
      return NextResponse.json({ error: t('media.idRequired') }, { status: 400 })
    }

    let accountId: string
    let userId: string
    try {
      const ctx = await getCurrentAccount()
      accountId = ctx.accountId
      userId = ctx.userId
    } catch (err) {
      return toErrorResponse(err)
    }

    const limit = checkRateLimit(`whatsapp-media:${userId}`, RATE_LIMITS.whatsappMedia)
    if (!limit.success) return rateLimitResponse(limit)

    const config = await getWhatsappConfig(accountId)
    if (!config) {
      return NextResponse.json({ error: t('common.whatsappNotConfigured') }, { status: 400 })
    }

    const accessToken = decrypt(config.access_token)
    const mediaInfo = await getMediaUrl({ mediaId, accessToken })
    const { stream, contentType, contentLength } = await openMediaStream({
      downloadUrl: mediaInfo.url,
      accessToken,
    })

    const headers = new Headers(mediaProxyHeaders(mediaId, contentType || mediaInfo.mimeType))
    if (contentLength !== null) headers.set('Content-Length', String(contentLength))

    return new Response(stream, { status: 200, headers })
  } catch (error) {
    console.error('Error in WhatsApp media GET:', error)
    return NextResponse.json({ error: t('media.fetchFailed') }, { status: 500 })
  }
}
