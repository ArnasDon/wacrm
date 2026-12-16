import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { runAutomationsForTrigger, type AutomationContext } from '@/lib/automations/engine'
import { conversationInScope } from '@/lib/automations/conversation-scope'
import { assertStepPermissions } from '@/lib/automations/step-permissions'
import { supabaseAdmin } from '@/lib/supabase/admin'
import type { AutomationTriggerType } from '@/types'

/**
 * Manual trigger for testing or for external integrations that want
 * to fire automations. Auth is required — we resolve the caller's
 * account_id and dispatch over the account's automations.
 */
export async function POST(request: Request) {
  // Firing automations sends outbound WhatsApp — a write action. Require
  // at least `agent`; a viewer must not be able to trigger sends.
  let accountId: string
  let body: { trigger_type?: string; contact_id?: string; context?: AutomationContext } | null
  try {
    const ctx = await requireRole('agent')
    accountId = ctx.accountId
    body = await request.json().catch(() => null)
    if (!body?.trigger_type) {
      return NextResponse.json({ error: 'trigger_type required' }, { status: 400 })
    }
    // Anything this call can set off must be within the caller's own reach.
    const { data: steps, error } = await supabaseAdmin().from('automation_steps')
      .select('step_type, automations!inner(account_id, trigger_type, is_active)')
      .eq('automations.account_id', accountId).eq('automations.trigger_type', body.trigger_type)
      .eq('automations.is_active', true)
    if (error) throw error
    await assertStepPermissions(ctx, steps)
    const conversationId: unknown = body.context?.conversation_id
    if (
      conversationId != null &&
      !(await conversationInScope(supabaseAdmin(), conversationId, accountId, body.contact_id))
    ) {
      return NextResponse.json({ error: 'Conversation not found' }, { status: 404 })
    }
  } catch (err) {
    return toErrorResponse(err)
  }

  await runAutomationsForTrigger({
    accountId,
    triggerType: body.trigger_type as AutomationTriggerType,
    contactId: body.contact_id ?? null,
    context: body.context ?? {},
  })

  return NextResponse.json({ ok: true })
}
