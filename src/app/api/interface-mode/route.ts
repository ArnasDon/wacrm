import { NextResponse } from 'next/server'
import { isInterfaceMode } from '@/lib/interface-mode'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
export async function PUT(request: Request) {
  try {
    const { supabase, accountId } = await requireRole('admin')
    const body = await request.json().catch(() => null)
    if (!isInterfaceMode(body?.mode))
      return NextResponse.json({ error: 'Invalid interface mode' }, { status: 400 })
    const { error } = await supabase.from('accounts').update({ interface_mode: body.mode }).eq('id', accountId)
    if (error) throw error
    return NextResponse.json({ mode: body.mode })
  } catch (e) { return toErrorResponse(e) }
}
