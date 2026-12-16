import { supabaseAdmin } from '@/lib/supabase/admin'

/**
 * True when the assistant collects quotation requests for this company. The
 * pipeline is then managed by people only, including whatever an inbound
 * message sets off through flows and automations. Fails closed.
 */
export async function isCommercialIntake(accountId: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin().from('ai_configs')
    .select('is_active, auto_reply_enabled').eq('account_id', accountId).maybeSingle()
  return Boolean(error || (data?.is_active && data.auto_reply_enabled))
}
