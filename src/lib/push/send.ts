import webpush from 'web-push'
import { supabaseAdmin } from '@/lib/flows/admin-client'

/** Web Push to the assigned agent plus owner/admins. Never throws. */
export async function pushInboundMessage(args: {
  accountId: string
  conversationId: string
  title: string
  body: string
}): Promise<void> {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY
  const privateKey = process.env.VAPID_PRIVATE_KEY
  if (!publicKey || !privateKey) return
  try {
    webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:admin@example.com', publicKey, privateKey)
    const db = supabaseAdmin()
    const [{ data: conv }, { data: members }] = await Promise.all([
      db.from('conversations').select('assigned_agent_id').eq('id', args.conversationId).maybeSingle(),
      db.from('profiles').select('user_id, account_role').eq('account_id', args.accountId),
    ])
    const userIds = (members ?? [])
      .filter((m) => m.account_role === 'owner' || m.account_role === 'admin' || m.user_id === conv?.assigned_agent_id)
      .map((m) => m.user_id)
    if (userIds.length === 0) return
    const { data: subs } = await db.from('push_subscriptions').select('endpoint, subscription').in('user_id', userIds)
    const payload = JSON.stringify({
      title: args.title,
      body: args.body.slice(0, 120),
      url: `/inbox?c=${args.conversationId}`,
      tag: args.conversationId,
    })
    await Promise.all(
      (subs ?? []).map((s) =>
        webpush.sendNotification(s.subscription, payload, { TTL: 86400, urgency: 'high' }).catch(async (err) => {
          if (err?.statusCode === 404 || err?.statusCode === 410) {
            await db.from('push_subscriptions').delete().eq('endpoint', s.endpoint)
          } else console.warn('[push] send failed:', err?.statusCode ?? err?.message)
        }),
      ),
    )
  } catch (err) {
    console.warn('[push] skipped:', err)
  }
}
