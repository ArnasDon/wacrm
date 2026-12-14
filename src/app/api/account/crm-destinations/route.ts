import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { encryptCrmSecret } from '@/lib/crm/outbox'

export async function GET() {
  try {
    const { supabase, accountId } = await requireRole('viewer')
    const { data, error } = await supabase
      .from('crm_destinations')
      .select(
        'id, name, is_active, method, create_url, update_url, auth_type, headers, field_mappings, static_values, response_id_path, created_at',
      )
      .eq('account_id', accountId)
      .order('created_at', { ascending: true })
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 })
    }
    return NextResponse.json({ destinations: data ?? [] })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    const body = await request.json()
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    const createUrl = typeof body.createUrl === 'string' ? body.createUrl.trim() : ''
    if (!name || !createUrl) {
      return NextResponse.json(
        { error: 'name and createUrl required' },
        { status: 400 },
      )
    }

    const authSecret =
      typeof body.authSecret === 'string' && body.authSecret.trim()
        ? encryptCrmSecret(body.authSecret.trim())
        : null

    const { data, error } = await supabase
      .from('crm_destinations')
      .insert({
        account_id: accountId,
        name,
        create_url: createUrl,
        update_url: typeof body.updateUrl === 'string' ? body.updateUrl : null,
        method: body.method === 'PUT' || body.method === 'PATCH' ? body.method : 'POST',
        auth_type: body.authType || 'none',
        auth_secret: authSecret,
        headers: body.headers || {},
        field_mappings: body.fieldMappings || [],
        static_values: body.staticValues || {},
        response_id_path: body.responseIdPath || 'id',
        created_by: userId,
      })
      .select(
        'id, name, is_active, method, create_url, update_url, auth_type, headers, field_mappings, static_values, response_id_path, created_at',
      )
      .single()

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 })
    }
    return NextResponse.json({ destination: data }, { status: 201 })
  } catch (err) {
    return toErrorResponse(err)
  }
}
