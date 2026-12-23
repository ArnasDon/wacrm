import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import {
  createAutomation,
  getAutomationById,
  type AutomationStepInput,
} from '@/lib/db/repositories/automation.repo'
import { newUuid } from '@/lib/db/schema-helpers'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  let accountId: string
  let userId: string
  try {
    const ctx = await requireRole('agent')
    accountId = ctx.accountId
    userId = ctx.userId
  } catch (err) {
    return toErrorResponse(err)
  }

  // Strictly account-scoped (GHSA-xvrq-88hg-44q6): ex-members cannot clone
  // automations from an account they no longer belong to.
  const original = await getAutomationById(accountId, id)
  if (!original) {
    return NextResponse.json({ error: t('common.notFound') }, { status: 404 })
  }

  const idMap = new Map<string, string>()
  for (const s of original.steps ?? []) {
    idMap.set(s.id, newUuid())
  }
  const clonedSteps: AutomationStepInput[] = (original.steps ?? []).map((s) => ({
    id: idMap.get(s.id)!,
    parentStepId: s.parent_step_id ? (idMap.get(s.parent_step_id) ?? null) : null,
    branch: s.branch,
    stepType: s.step_type,
    stepConfig: s.step_config,
    position: s.position,
  }))

  const copy = await createAutomation(accountId, userId, {
    name: t('automations.copyName', { name: original.name }),
    description: original.description,
    triggerType: original.trigger_type,
    triggerConfig: original.trigger_config,
    isActive: false,
    steps: clonedSteps,
  })

  return NextResponse.json({ automation: copy }, { status: 201 })
}
