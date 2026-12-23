import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import {
  createAutomation,
  listAutomations,
} from '@/lib/db/repositories/automation.repo'
import { flattenStepsForRepo, type RawBuilderStep } from '@/lib/automations/steps-shape'
import { getTemplate } from '@/lib/automations/templates'
import {
  validateStepsForActivation,
  validateTriggerForActivation,
} from '@/lib/automations/validate'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

export async function GET() {
  try {
    const ctx = await getCurrentAccount()
    const automations = await listAutomations(ctx.accountId)
    return NextResponse.json({ automations })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  let ctx: { accountId: string; userId: string }
  try {
    ctx = await requireRole('agent')
  } catch (err) {
    return toErrorResponse(err)
  }

  const body = await request.json().catch(() => null)
  if (!body) return NextResponse.json({ error: t('common.invalidJson') }, { status: 400 })

  const { name, description, trigger_type, trigger_config, is_active, steps, template } = body

  let effectiveSteps: RawBuilderStep[] | undefined = Array.isArray(steps)
    ? (steps as RawBuilderStep[])
    : undefined
  let effectiveName = name
  let effectiveDescription = description
  let effectiveTriggerType = trigger_type
  let effectiveTriggerConfig = trigger_config

  if (template && (!effectiveSteps || effectiveSteps.length === 0)) {
    const tpl = getTemplate(template)
    if (tpl) {
      effectiveName = effectiveName ?? tpl.name
      effectiveDescription = effectiveDescription ?? tpl.description
      effectiveTriggerType = effectiveTriggerType ?? tpl.trigger_type
      effectiveTriggerConfig = effectiveTriggerConfig ?? tpl.trigger_config
      effectiveSteps = tpl.steps as unknown as RawBuilderStep[]
    }
  }

  if (!effectiveName || !effectiveTriggerType) {
    return NextResponse.json(
      { error: t('automations.nameTriggerRequired') },
      { status: 400 },
    )
  }

  if (is_active) {
    const issues = [
      ...validateTriggerForActivation(effectiveTriggerType, effectiveTriggerConfig ?? {}),
      ...validateStepsForActivation(
        (effectiveSteps ?? []) as unknown as {
          step_type: string
          step_config: Record<string, unknown>
        }[],
      ),
    ]
    if (issues.length > 0) {
      return NextResponse.json(
        { error: t('automations.invalidActivateConfig'), issues },
        { status: 400 },
      )
    }
  }

  const automation = await createAutomation(ctx.accountId, ctx.userId, {
    name: String(effectiveName),
    description: typeof effectiveDescription === 'string' ? effectiveDescription : null,
    triggerType: String(effectiveTriggerType),
    triggerConfig: (effectiveTriggerConfig ?? {}) as Record<string, unknown>,
    isActive: Boolean(is_active),
    steps: effectiveSteps ? flattenStepsForRepo(effectiveSteps) : [],
  })

  return NextResponse.json({ automation }, { status: 201 })
}
