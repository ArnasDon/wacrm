import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { validHours } from '@/lib/handoff/hours'

export async function GET() {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const { data, error } = await supabase.from('handoff_settings').select('timezone,hours,reminder_minutes')
      .eq('account_id', accountId).maybeSingle()
    if (error) throw error
    return NextResponse.json({ settings: data })
  } catch (e) { return toErrorResponse(e) }
}
export async function PUT(request: Request) {
  try {
    const { supabase, accountId } = await requireRole('owner')
    const body: unknown = await request.json().catch(() => null)
    if (!validHours(body)) return NextResponse.json({ error: 'Invalid hours or timezone' }, { status: 400 })
    const { error } = await supabase.from('handoff_settings').upsert({
      account_id: accountId, timezone: body.timezone, hours: body.hours, reminder_minutes: body.reminder_minutes,
    })
    if (error) throw error
    return NextResponse.json({ success: true })
  } catch (e) { return toErrorResponse(e) }
}

