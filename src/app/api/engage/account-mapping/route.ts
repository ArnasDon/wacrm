import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

/** GET /api/engage/account-mapping (admin+) — returns only this account's provider mapping. */
export async function GET() {
  try {
    const { accountId } = await requireRole('admin')
    const { data, error } = await supabaseAdmin()
      .from('engage_account_mappings')
      .select('provider_org_id,phone_number_id,created_at,updated_at')
      .eq('account_id', accountId)
      .order('created_at', { ascending: false })
    if (error) {
      console.error('[engage/mapping GET]', error)
      return NextResponse.json({ error: 'Could not load WhatsApp routing.' }, { status: 500 })
    }
    return NextResponse.json({ configured: Boolean(data?.length), mappings: data ?? [] })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/**
 * POST /api/engage/account-mapping (admin+)
 * Binds one provider org + phone number to the caller's CSC account.
 * A phone number can never be claimed by a second account.
 */
export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`engage-mapping:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const body = await request.json().catch(() => null)
    const providerOrgId = typeof body?.provider_org_id === 'string' ? body.provider_org_id.trim() : ''
    const phoneNumberId = typeof body?.phone_number_id === 'string' ? body.phone_number_id.trim() : ''
    if (!providerOrgId || !phoneNumberId || providerOrgId.length > 128 || phoneNumberId.length > 128) {
      return NextResponse.json({ error: 'Enter a valid Engage organisation ID and WhatsApp phone number ID.' }, { status: 400 })
    }

    const db = supabaseAdmin()
    const { data: account, error: accountError } = await db
      .from('accounts')
      .select('owner_user_id')
      .eq('id', accountId)
      .maybeSingle()
    if (accountError || !account) {
      console.error('[engage/mapping POST] account lookup failed', accountError)
      return NextResponse.json({ error: 'Could not verify this CSC account.' }, { status: 500 })
    }

    const { data: claimed, error: claimError } = await db
      .from('engage_account_mappings')
      .select('account_id')
      .eq('phone_number_id', phoneNumberId)
      .maybeSingle()
    if (claimError) {
      console.error('[engage/mapping POST] claim lookup failed', claimError)
      return NextResponse.json({ error: 'Could not verify number ownership.' }, { status: 500 })
    }
    if (claimed && claimed.account_id !== accountId) {
      return NextResponse.json({ error: 'This WhatsApp number is already linked to another CSC account.' }, { status: 409 })
    }

    const { error } = await db.from('engage_account_mappings').upsert({
      provider_org_id: providerOrgId,
      phone_number_id: phoneNumberId,
      account_id: accountId,
      owner_user_id: account.owner_user_id,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'phone_number_id' })
    if (error) {
      console.error('[engage/mapping POST] save failed', error)
      return NextResponse.json({ error: 'Could not save WhatsApp routing.' }, { status: 500 })
    }
    return NextResponse.json({ success: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
