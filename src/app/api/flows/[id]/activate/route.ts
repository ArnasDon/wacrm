import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { getFlowById, updateFlowStatus } from '@/lib/db/repositories/flow.repo'
import { validateFlowForActivation } from '@/lib/flows/validate'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params
  let accountId: string
  try {
    accountId = (await requireRole('agent')).accountId
  } catch (err) {
    return toErrorResponse(err)
  }

  const body = (await request.json().catch(() => null)) as {
    status?: 'draft' | 'active' | 'archived'
  } | null
  const status = body?.status
  if (!status || !['draft', 'active', 'archived'].includes(status)) {
    return NextResponse.json({ error: t('flows.statusInvalid') }, { status: 400 })
  }

  const existing = await getFlowById(accountId, id)
  if (!existing) {
    return NextResponse.json({ error: t('common.notFound') }, { status: 404 })
  }

  if (status === 'active') {
    const issues = validateFlowForActivation(
      {
        name: existing.name,
        trigger_type: existing.trigger_type,
        trigger_config: existing.trigger_config,
        entry_node_id: existing.entry_node_id,
      },
      (existing.nodes ?? []).map((n) => ({
        node_key: n.node_key,
        node_type: n.node_type,
        config: n.config,
      })),
    )
    if (issues.some((i) => i.severity === 'error')) {
      return NextResponse.json({ error: t('flows.cannotActivate'), issues }, { status: 422 })
    }
  }

  const updated = await updateFlowStatus(accountId, id, status)
  if (!updated) {
    return NextResponse.json({ error: t('common.notFound') }, { status: 404 })
  }
  return NextResponse.json({ flow: updated })
}
