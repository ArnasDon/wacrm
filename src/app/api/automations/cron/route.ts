import { resumeDueAutomations } from '@/lib/automations/resume'
import { withCron } from '@/lib/observability/cron'
import { log } from '@/lib/observability/log'
import { supabaseAdmin } from '@/lib/supabase/admin'

/**
 * Reopen snoozed conversations and resume the automations whose wait is over,
 * or that a stopped process left halfway. Every minute, see
 * docs/operations/tareas-programadas.md. Overlapping runs are safe: each wait
 * is claimed before it is resumed.
 */
export const GET = withCron('automations', async () => {
  const { error: snoozeError } = await supabaseAdmin().rpc('reopen_due_conversations')
  if (snoozeError) log.error('snooze.failed', { error: snoozeError })

  const waits = await resumeDueAutomations()
  return { ...waits, failed: waits.failed + (snoozeError ? 1 : 0) }
})
