import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'

// Only real browser push services: the server POSTs to this URL later.
const PUSH_HOSTS = /(^|\.)(googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com|push\.apple\.com)$/

export async function POST(request: Request) {
  try {
    const { userId } = await getCurrentAccount()
    const sub = await request.json().catch(() => null)
    let ok = false
    try {
      const url = new URL(sub?.endpoint)
      ok = url.protocol === 'https:' && PUSH_HOSTS.test(url.hostname) && !!sub.keys?.p256dh && !!sub.keys?.auth
    } catch {}
    if (!ok) return NextResponse.json({ error: 'Invalid subscription' }, { status: 400 })
    const { error } = await supabaseAdmin()
      .from('push_subscriptions')
      .upsert({ endpoint: sub.endpoint, user_id: userId, subscription: sub })
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
