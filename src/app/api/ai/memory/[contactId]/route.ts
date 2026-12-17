import { NextResponse } from 'next/server'
import { toErrorResponse } from '@/lib/auth/account'
import { hasAccountPermission, requirePermission } from '@/lib/auth/permissions-server'
import { isSafeMemoryValue, memoryKind } from '@/lib/ai/commercial-memory'
import { supabaseAdmin } from '@/lib/supabase/admin'

type Params = { params: Promise<{ contactId: string }> }

async function findContact(
  ctx: Awaited<ReturnType<typeof requirePermission>>,
  contactId: string,
) {
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(contactId)) return null
  const { data, error } = await ctx.supabase.from('contacts')
    .select('id').eq('account_id', ctx.accountId).eq('id', contactId).maybeSingle()
  if (error) throw error
  return data
}

export async function GET(_request: Request, { params }: Params) {
  try {
    const ctx = await requirePermission('contacts.read')
    const { contactId } = await params
    if (!await findContact(ctx, contactId)) return NextResponse.json({ error: 'Contacto no disponible' }, { status: 404 })
    const [{ data, error }, canWrite] = await Promise.all([
      ctx.supabase.from('ai_contact_memory').select('kind, value, source, expires_at')
        .eq('account_id', ctx.accountId).eq('contact_id', contactId),
      hasAccountPermission(ctx, 'memory.write'),
    ])
    if (error) throw error
    return NextResponse.json({ memories: data, canWrite }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (err) { return toErrorResponse(err) }
}

export async function PUT(request: Request, { params }: Params) {
  try {
    const ctx = await requirePermission('memory.write')
    const { contactId } = await params
    if (!await findContact(ctx, contactId)) return NextResponse.json({ error: 'Contacto no disponible' }, { status: 404 })
    const body = await request.json().catch(() => null)
    const kind = body?.kind
    const value = body?.value === null ? null : typeof body?.value === 'string' ? body.value.trim() : ''
    if (!memoryKind(kind) || (value !== null && !isSafeMemoryValue(kind, value))) {
      return NextResponse.json({ error: 'Usa un dato comercial breve y sin información sensible.', code: 'personal_data' }, { status: 400 })
    }

    const db = supabaseAdmin()
    const { data: settings, error: configError } = await db.from('ai_configs')
      .select('commercial_memory_days').eq('account_id', ctx.accountId).maybeSingle()
    if (configError) throw configError
    const dailyMs = 86400000
    const expiresAt = new Date(Date.now() + (settings?.commercial_memory_days ?? 180) * dailyMs)
    const { error } = await db.from('ai_contact_memory').upsert({
      account_id: ctx.accountId, contact_id: contactId, kind, value, source: 'manual',
      updated_by: ctx.userId, updated_at: new Date().toISOString(), source_message_id: null,
      expires_at: expiresAt.toISOString(),
    })
    if (error) throw error
    return NextResponse.json({ success: true })
  } catch (err) { return toErrorResponse(err) }
}
