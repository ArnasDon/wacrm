import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'

export async function GET(request: Request) {
  try {
    const { supabase, accountId } = await requireRole('viewer')
    const url = new URL(request.url)
    const q = url.searchParams.get('q')?.trim() || ''
    const status = url.searchParams.get('status')?.trim() || ''
    const channel = url.searchParams.get('channel')?.trim() || ''
    const limit = Math.min(Number(url.searchParams.get('limit') || 50), 200)

    let query = supabase
      .from('enquiries')
      .select(
        '*, contact:contacts(id, name, phone, email), attribution:enquiry_attribution_events(*)',
      )
      .eq('account_id', accountId)
      .order('created_at', { ascending: false })
      .limit(limit)

    if (status) query = query.eq('qualification_status', status)
    if (channel) query = query.eq('channel', channel)
    if (q) {
      query = query.or(
        `name.ilike.%${q}%,email.ilike.%${q}%,phone.ilike.%${q}%,enquiry_number.ilike.%${q}%,requirement.ilike.%${q}%`,
      )
    }

    const { data, error } = await query
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 })
    }
    return NextResponse.json({ enquiries: data ?? [] })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function PATCH(request: Request) {
  try {
    const { supabase, accountId } = await requireRole('agent')
    const body = await request.json()
    const id = typeof body.id === 'string' ? body.id : ''
    if (!id) {
      return NextResponse.json({ error: 'id required' }, { status: 400 })
    }

    const patch: Record<string, unknown> = {}
    for (const key of [
      'name',
      'email',
      'phone',
      'requirement',
      'budget',
      'location',
      'timeline',
      'project_or_product',
      'qualification_status',
      'notes',
      'summary',
      'assigned_agent_id',
    ] as const) {
      if (key in body) patch[key] = body[key]
    }

    const { data, error } = await supabase
      .from('enquiries')
      .update(patch)
      .eq('id', id)
      .eq('account_id', accountId)
      .select()
      .single()

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 })
    }
    return NextResponse.json({ enquiry: data })
  } catch (err) {
    return toErrorResponse(err)
  }
}
