import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { validSubscription, type PushSubscriptionData } from '@/lib/handoff/push'

export async function GET() {
  try {
    await getCurrentAccount()
    const key = process.env.VAPID_PUBLIC_KEY
    return NextResponse.json({ publicKey: key || null })
  } catch (e) { return toErrorResponse(e) }
}
export async function POST(request: Request) {
  try {
    const { accountId, userId } = await getCurrentAccount()
    const sub = await request.json().catch(() => null) as PushSubscriptionData | null
    if (!sub || !validSubscription(sub))
      return NextResponse.json({ error: 'Invalid subscription' }, { status: 400 })
    const { error } = await supabaseAdmin().from('handoff_push_subscriptions').upsert({
      account_id: accountId, user_id: userId, endpoint: sub.endpoint, subscription: sub,
    }, { onConflict: 'endpoint' })
    if (error) throw new Error('Subscription save failed')
    return NextResponse.json({ success: true })
  } catch (e) { return toErrorResponse(e) }
}
export async function DELETE(request: Request) {
  try {
    const { accountId, userId } = await getCurrentAccount()
    const body = await request.json().catch(() => null)
    if (typeof body?.endpoint !== 'string') return NextResponse.json({ error: 'Endpoint required' }, { status: 400 })
    const { error } = await supabaseAdmin().from('handoff_push_subscriptions').delete()
      .eq('account_id', accountId).eq('user_id', userId).eq('endpoint', body.endpoint)
    if (error) throw new Error('Subscription removal failed')
    return NextResponse.json({ success: true })
  } catch (e) { return toErrorResponse(e) }
}

