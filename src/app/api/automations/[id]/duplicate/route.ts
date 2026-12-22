import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { copySteps } from '@/lib/automations/steps-tree'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params

  // Duplicating creates a new automation row — a write. Enforce `agent`
  // (the service-role client below bypasses the agent-gated
  // automations_insert RLS).
  let accountId: string
  let userId: string
  try {
    const ctx = await requireRole('agent')
    accountId = ctx.accountId
    userId = ctx.userId
  } catch (err) {
    return toErrorResponse(err)
  }

  // Match on `account_id`, not `user_id` — see the tenancy note in the
  // sibling [id]/route.ts (GHSA-xvrq-88hg-44q6). `user_id` records the
  // author and survives removal from the account, so scoping the source
  // row by it let an ex-member clone an automation straight back into
  // the account they no longer belong to.
  const admin = supabaseAdmin()
  const { data: original, error: origErr } = await admin
    .from('automations')
    .select('*')
    .eq('id', id)
    .eq('account_id', accountId)
    .maybeSingle()
  if (origErr) return NextResponse.json({ error: origErr.message }, { status: 500 })
  if (!original) return NextResponse.json({ error: t('common.notFound') }, { status: 404 })

  const { data: copy, error: copyErr } = await admin
    .from('automations')
    .insert({
      // Clone into the caller's own account. Equal to
      // `original.account_id` by construction now that the lookup above
      // is account-scoped; written from the caller's context so the
      // insert can never land in an account they aren't a member of.
      account_id: accountId,
      user_id: userId,
      name: t('automations.copyName', { name: original.name }),
      description: original.description,
      trigger_type: original.trigger_type,
      trigger_config: original.trigger_config,
      is_active: false,
    })
    .select()
    .single()
  if (copyErr || !copy) {
    return NextResponse.json({ error: copyErr?.message ?? t('automations.copyFailed') }, { status: 500 })
  }

  const stepsError = await copySteps(id, copy.id).catch((err: Error) => err.message)
  if (stepsError) {
    console.error('[POST /api/automations/:id/duplicate] copying steps failed:', stepsError)
    const { error: cleanupError } = await admin
      .from('automations')
      .delete()
      .eq('id', copy.id)
      .eq('account_id', accountId)
    if (cleanupError) {
      console.error('[POST /api/automations/:id/duplicate] removing the empty copy failed:', cleanupError.message)
    }
    return NextResponse.json({ error: t('automations.copyFailed') }, { status: 500 })
  }

  return NextResponse.json({ automation: copy }, { status: 201 })
}
