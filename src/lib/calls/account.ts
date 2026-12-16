import { supabaseAdmin } from '@/lib/supabase/admin'

export const callSettingsColumns = 'distribution_enabled, outbound_enabled, transcription_enabled, priority_seconds, callback_minutes, timezone, weekdays, work_start, work_end'

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)
}

export async function connectedCallingLine(accountId: string) {
  const { data, error } = await supabaseAdmin().from('whatsapp_config')
    .select('phone_number_id').eq('account_id', accountId).eq('status', 'connected').maybeSingle()
  if (error) throw error
  return data?.phone_number_id as string | undefined
}

export async function callingSettings(accountId: string, line: string) {
  const { data, error } = await supabaseAdmin().from('call_workspace_settings').select(callSettingsColumns)
    .eq('account_id', accountId).eq('phone_number_id', line).maybeSingle()
  if (error) throw error
  return data
}

export function isValidSchedule(weekdays: unknown, start: unknown, end: unknown) {
  const hhmm = /^(?:[01]\d|2[0-3]):[0-5]\d$/
  return Array.isArray(weekdays) && weekdays.length >= 1 && weekdays.length <= 7 &&
    weekdays.every((day) => Number.isInteger(day) && day >= 1 && day <= 7) &&
    typeof start === 'string' && hhmm.test(start) && typeof end === 'string' && hhmm.test(end) && start < end
}
