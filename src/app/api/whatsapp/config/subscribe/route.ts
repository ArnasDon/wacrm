import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { decrypt } from '@/lib/whatsapp/encryption'
import { subscribeWabaToApp } from '@/lib/whatsapp/meta-api'
import { explainMetaError, metaErrorPayload } from '@/lib/whatsapp/meta-error-explain'
import { metaSetupSignal, runSubscriptionCheck } from '@/lib/whatsapp/setup-checks'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

function readAccessToken(stored: string): string | null {
  try {
    return decrypt(stored)
  } catch {
    return null
  }
}

export async function POST() {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')

    const limit = checkRateLimit(`whatsapp-admin:${userId}`, RATE_LIMITS.whatsappAdmin)
    if (!limit.success) return rateLimitResponse(limit)

    const { data: config, error } = await supabase
      .from('whatsapp_config')
      .select('waba_id, access_token, app_id')
      .eq('account_id', accountId)
      .maybeSingle()

    if (error) {
      console.error('[whatsapp/config/subscribe] config read failed:', error.code)
      return NextResponse.json({ error: t('whatsappConfig.fetchFailed') }, { status: 500 })
    }
    if (!config) {
      return NextResponse.json({ error: t('whatsappConfig.noConfigShort') }, { status: 404 })
    }
    if (!config.waba_id) {
      return NextResponse.json({ error: t('whatsappConfig.noWabaId'), field: 'waba_id' }, { status: 400 })
    }

    const accessToken = readAccessToken(config.access_token)
    if (!accessToken) {
      return NextResponse.json({ error: t('whatsappConfig.tokenUndecryptable') }, { status: 400 })
    }

    try {
      await subscribeWabaToApp({ wabaId: config.waba_id, accessToken, signal: metaSetupSignal() })
    } catch (err) {
      const explained = explainMetaError(err, 'subscribe_waba', { wabaId: config.waba_id })
      console.error('[whatsapp/config/subscribe] Meta subscribe failed:', explained.code, explained.fbtraceId)
      return NextResponse.json(
        { error: explained.summary || t('whatsappConfig.subscribeFailed'), meta: metaErrorPayload(explained) },
        { status: explained.httpStatus },
      )
    }

    const check = await runSubscriptionCheck({
      wabaId: config.waba_id,
      accessToken,
      appId: config.app_id || process.env.META_APP_ID || null,
    })
    return NextResponse.json({ success: true, check })
  } catch (err) {
    return toErrorResponse(err)
  }
}
