import { supabaseAdmin } from '@/lib/flows/admin-client'
import { sendPush, type PushSubscriptionData } from './push'

type Db = ReturnType<typeof supabaseAdmin>
type Chat = { id: string; assigned_agent_id: string | null; handoff_pending: boolean;
  ai_handoff_summary: string | null }

export async function processHandoffJob(db: Db, jobId: string): Promise<void> {
  const { data: job, error } = await db.from('handoff_jobs').select('*').eq('id', jobId).maybeSingle()
  if (error || !job || job.completed_at) return
  if (!job.conversation_ids?.length) {
    await db.from('handoff_jobs').update({ completed_at: new Date().toISOString() }).eq('id', job.id)
    return
  }
  if (job.kind !== 'handoff') {
    const { data: settings } = await db.from('handoff_settings').select('*')
      .eq('account_id', job.account_id).maybeSingle()
    const { reminderSlot } = await import('./hours')
    const slot = settings && reminderSlot(settings as import('./hours').HandoffHours, new Date())
    const key = slot && [job.account_id, slot.date, job.kind === 'digest' ? 'digest' : slot.slot].join(':')
    if (!slot || job.dedupe_key !== key) {
      await db.from('handoff_jobs').update({ completed_at: new Date().toISOString() }).eq('id', job.id)
      return
    }
  }
  const { data: members, error: memberError } = await db.from('profiles')
    .select('user_id,email').eq('account_id', job.account_id)
  if (memberError || !members) return
  if (members.length) {
    const { error: insertError } = await db.from('handoff_deliveries').upsert(
      members.map(m => ({ job_id: job.id, user_id: m.user_id })),
      { onConflict: 'job_id,user_id', ignoreDuplicates: true })
    if (insertError) return
  }
  const { data: deliveries } = await db.from('handoff_deliveries').select('user_id,status').eq('job_id', job.id)
  for (const delivery of deliveries ?? []) {
    if (delivery.status === 'sent' || delivery.status === 'skipped') continue
    const { data: leased } = await db.rpc('lease_handoff_delivery', { p_job: job.id, p_user: delivery.user_id })
    if (!leased) continue
    let status = 'pending'
    try {
      // Recheck membership immediately before delivery, including on retries.
      const { data: member, error: memberError } = await db.from('profiles').select('user_id,email')
        .eq('account_id', job.account_id).eq('user_id', delivery.user_id).maybeSingle()
      if (memberError) throw new Error('Membership lookup failed')
      if (!member) { status = 'skipped'; continue }
      const { data: rows, error: chatError } = await db.from('conversations')
        .select('id,assigned_agent_id,handoff_pending,ai_handoff_summary')
        .eq('account_id', job.account_id).in('id', job.conversation_ids)
      if (chatError) throw new Error('Conversation lookup failed')
      const chats = ((rows ?? []) as Chat[]).filter(c => c.handoff_pending &&
        (job.kind === 'handoff' || !c.assigned_agent_id))
      if (!chats.length) { status = 'skipped'; continue }
      const title = job.kind === 'handoff' ? 'Human handoff' :
        job.kind === 'digest' ? 'Opening handoff digest' : 'Unclaimed handoff reminder'
      const body = chats.map(c => (c.ai_handoff_summary || 'Customer needs a person') +
        (chats.length > 1 ? '\n/inbox?c=' + c.id : '')).join('\n\n')
      const path = chats.length === 1 ? '/inbox?c=' + chats[0].id : '/notifications'
      const { error: noticeError } = await db.from('notifications').upsert({
        account_id: job.account_id, user_id: member.user_id, type: 'handoff',
        conversation_id: chats.length === 1 ? chats[0].id : null, title, body, handoff_job_id: job.id,
      }, { onConflict: 'handoff_job_id,user_id', ignoreDuplicates: true })
      if (noticeError) throw new Error('Notification storage failed')
      const { data: subscriptions, error: subError } = await db.from('handoff_push_subscriptions')
        .select('id,subscription').eq('account_id', job.account_id).eq('user_id', member.user_id)
      if (subError) throw new Error('Subscription lookup failed')
      let pushed = false
      for (const sub of subscriptions ?? []) {
        try {
          const code = await sendPush(sub.subscription as PushSubscriptionData,
            JSON.stringify({ title, body: chats.length > 1 ? chats.length + ' unclaimed chats. Open notifications for the full list.' : body.slice(0, 700), path }))
          if (code >= 200 && code < 300) pushed = true
          if (code === 404 || code === 410) await db.from('handoff_push_subscriptions').delete().eq('id', sub.id)
        } catch { /* Try other devices and then email. Never log subscription data. */ }
      }
      if (pushed) status = 'sent'
      else if (member.email && process.env.RESEND_API_KEY && process.env.HANDOFF_EMAIL_FROM && process.env.NEXT_PUBLIC_SITE_URL) {
        const base = new URL(process.env.NEXT_PUBLIC_SITE_URL)
        if (base.protocol !== 'https:') throw new Error('HTTPS application URL required')
        const res = await fetch('https://api.resend.com/emails', {
          method: 'POST', signal: AbortSignal.timeout(10000),
          headers: { Authorization: 'Bearer ' + process.env.RESEND_API_KEY, 'Content-Type': 'application/json',
            'Idempotency-Key': job.id + '/' + member.user_id },
          body: JSON.stringify({ from: process.env.HANDOFF_EMAIL_FROM, to: [member.email], subject: title,
            text: body.replaceAll('/inbox?c=', base.origin + '/inbox?c=') + '\n\n' + new URL(path, base).toString() }),
        })
        if (res.ok) status = 'sent'
      }
    } catch { /* Leave pending for the next timer run. */ }
    finally {
      await db.from('handoff_deliveries').update({ status, leased_at: null })
        .eq('job_id', job.id).eq('user_id', delivery.user_id)
    }
  }
  const { count } = await db.from('handoff_deliveries').select('*', { count: 'exact', head: true })
    .eq('job_id', job.id).in('status', ['pending','sending'])
  if (count === 0) await db.from('handoff_jobs').update({ completed_at: new Date().toISOString() }).eq('id', job.id)
}

export async function enqueueReminders(db: Db, now = new Date()): Promise<void> {
  const { data: settings } = await db.from('handoff_settings').select('*')
  const { reminderSlot } = await import('./hours')
  for (const s of settings ?? []) {
    const slot = reminderSlot(s as import('./hours').HandoffHours, now)
    if (!slot) continue
    const { data: chats } = await db.from('conversations').select('id')
      .eq('account_id', s.account_id).eq('handoff_pending', true).is('assigned_agent_id', null)
    const ids = (chats ?? []).map(c => c.id)
    // Record the opening even when the queue is empty. New chats then wait for the next interval.
    const { data: digest } = await db.from('handoff_jobs').upsert({
      account_id: s.account_id, dedupe_key: [s.account_id, slot.date, 'digest'].join(':'),
      conversation_ids: ids, kind: 'digest',
    }, { onConflict: 'dedupe_key', ignoreDuplicates: true }).select('id')
    if (digest?.length || slot.slot === 0 || !ids.length) continue
    await db.from('handoff_jobs').upsert({ account_id: s.account_id,
      dedupe_key: [s.account_id, slot.date, slot.slot].join(':'),
      conversation_ids: ids, kind: 'reminder',
    }, { onConflict: 'dedupe_key', ignoreDuplicates: true })
  }
}

