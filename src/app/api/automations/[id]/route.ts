import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import {
  deleteAutomation,
  getAutomationById,
  updateAutomation,
} from '@/lib/db/repositories/automation.repo'
import {
  buildStepsTreeFromFlat,
  flattenStepsForRepo,
} from '@/lib/automations/steps-shape'
import {
  validateStepsForActivation,
  validateTriggerForActivation,
} from '@/lib/automations/validate'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  let accountId: string
  try {
    const ctx = await getCurrentAccount()
    accountId = ctx.accountId
  } catch (err) {
    return toErrorResponse(err)
  }

  const automation = await getAutomationById(accountId, id)
  if (!automation) return NextResponse.json({ error: t('common.notFound') }, { status: 404 })

  const steps = buildStepsTreeFromFlat(automation.steps ?? [])
  return NextResponse.json({ automation, steps })
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  let accountId: string
  try {
    const ctx = await requireRole('agent')
    accountId = ctx.accountId
  } catch (err) {
    return toErrorResponse(err)
  }

  const body = await request.json().catch(() => null)
  if (!body) return NextResponse.json({ error: t('common.invalidJson') }, { status: 400 })

  const existing = await getAutomationById(accountId, id)
  if (!existing) {
    return NextResponse.json({ error: t('common.notFound') }, { status: 404 })
  }

  const patch: Parameters<typeof updateAutomation>[2] = {}
  if ('name' in body && typeof body.name === 'string') patch.name = body.name
  if ('description' in body && (body.description === null || typeof body.description === 'string')) {
    patch.description = body.description
  }
  if ('trigger_type' in body && typeof body.trigger_type === 'string') {
    patch.triggerType = body.trigger_type
  }
  if ('trigger_config' in body && body.trigger_config && typeof body.trigger_config === 'object') {
    patch.triggerConfig = body.trigger_config as Record<string, unknown>
  }
  if ('is_active' in body && typeof body.is_active === 'boolean') {
    patch.isActive = body.is_active
  }
  if (Array.isArray(body.steps)) {
    patch.steps = flattenStepsForRepo(body.steps)
  }

  const willBeActive = patch.isActive !== undefined ? patch.isActive : existing.is_active
  if (willBeActive) {
    const mergedTriggerType = patch.triggerType ?? existing.trigger_type
    const mergedTriggerConfig = patch.triggerConfig ?? existing.trigger_config
    const mergedSteps = Array.isArray(body.steps)
      ? (body.steps as { step_type: string; step_config: Record<string, unknown> }[])
      : buildStepsTreeFromFlat(existing.steps ?? [])
    const issues = [
      ...validateTriggerForActivation(mergedTriggerType, mergedTriggerConfig),
      ...validateStepsForActivation(mergedSteps),
    ]
    if (issues.length > 0) {
      return NextResponse.json(
        { error: t('automations.invalidActiveConfig'), issues },
        { status: 400 },
      )
    }
  }

  const updated = await updateAutomation(accountId, id, patch)
  if (!updated) {
    return NextResponse.json({ error: t('common.notFound') }, { status: 404 })
  }

  return NextResponse.json({ ok: true })
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  let accountId: string
  try {
    const ctx = await requireRole('agent')
    accountId = ctx.accountId
  } catch (err) {
    return toErrorResponse(err)
  }

  const deleted = await deleteAutomation(accountId, id)
  if (!deleted) {
    return NextResponse.json({ error: t('common.notFound') }, { status: 404 })
  }
  return NextResponse.json({ ok: true })
}
