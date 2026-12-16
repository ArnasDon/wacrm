import { supabaseAdmin } from './admin-client'

const DUE_EXECUTIONS_PER_RUN = 50
const FUNCTION_NOT_FOUND_CODES = new Set(['PGRST202', '42883'])

export async function loadDueExecutions(now: string) {
  const admin = supabaseAdmin()
  const taken = await admin.rpc('claimable_automation_executions', {
    p_now: now,
    p_total_limit: DUE_EXECUTIONS_PER_RUN,
    p_per_account_limit: DUE_EXECUTIONS_PER_RUN,
  })
  if (!taken.error || !FUNCTION_NOT_FOUND_CODES.has(taken.error.code)) return taken

  return admin
    .from('automation_pending_executions')
    .select('*')
    .eq('status', 'pending')
    .lte('run_at', now)
    .order('run_at', { ascending: true })
    .limit(DUE_EXECUTIONS_PER_RUN)
}
