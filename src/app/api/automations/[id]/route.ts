import { isUuid } from '@/lib/http/uuid'
import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse, type AccountContext } from '@/lib/auth/account'
import { assertStepPermissions } from '@/lib/automations/step-permissions'
import { supabaseAdmin } from '@/lib/supabase/admin'
import {
  loadStepsTree,
  replaceSteps,
  type BuilderStepInput,
} from '@/lib/automations/steps-tree'
import {
  validateStepsForActivation,
  validateTriggerForActivation,
} from '@/lib/automations/validate'

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  let ctx: AccountContext
  try {
    ctx = await requireRole('viewer')
  } catch (err) {
    return toErrorResponse(err)
  }

  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const admin = supabaseAdmin()
  const { data: automation, error } = await admin
    .from('automations')
    .select('*')
    .eq('id', id)
    .eq('account_id', ctx.accountId)
    .maybeSingle()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (!automation) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const steps = await loadStepsTree(id)
  return NextResponse.json({ automation, steps })
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params

  // Editing an automation is a write — the RLS automations_update policy
  // requires `agent`, but this route mutates via the service-role client
  // which bypasses RLS, so enforce the role here.
  let ctx: AccountContext
  try {
    ctx = await requireRole('agent')
  } catch (err) {
    return toErrorResponse(err)
  }

  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const body = await request.json().catch(() => null)
  if (!body) return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })

  const admin = supabaseAdmin()

  // Tenancy check before we touch anything: `user_id` is only the author.
  // Load the fields we need to compute the post-patch "effective" state.
  const { data: existing, error: existingErr } = await admin
    .from('automations')
    .select('id, is_active, trigger_type, trigger_config')
    .eq('id', id)
    .eq('account_id', ctx.accountId)
    .maybeSingle()
  if (existingErr) return NextResponse.json({ error: existingErr.message }, { status: 500 })
  if (!existing) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }

  const update: Record<string, unknown> = {}

  // Saving new steps, or leaving the saved ones active, needs the permissions
  // behind each step. Whoever passes answers for them from now on.
  try {
    const steps = Array.isArray(body.steps)
      ? body.steps
      : (body.is_active ?? existing.is_active) ? await loadStepsTree(id) : null
    if (steps) {
      await assertStepPermissions(ctx, steps)
      update.updated_by = ctx.userId
    }
  } catch (err) {
    return toErrorResponse(err)
  }

  for (const k of [
    'name',
    'description',
    'trigger_type',
    'trigger_config',
    'is_active',
  ] as const) {
    if (k in body) update[k] = body[k]
  }

  // If this PATCH leaves the automation active (either explicitly
  // activating it OR editing an already-active one), validate the
  // merged configuration first. Activation is the natural gate — drafts
  // are still allowed to be incomplete.
  const willBeActive =
    typeof update.is_active === 'boolean' ? update.is_active : existing.is_active
  if (willBeActive) {
    const mergedTriggerType = (update.trigger_type ?? existing.trigger_type) as string
    const mergedTriggerConfig = update.trigger_config ?? existing.trigger_config
    const mergedSteps = Array.isArray(body.steps)
      ? (body.steps as { step_type: string; step_config: Record<string, unknown> }[])
      : await loadStepsTree(id)
    const issues = [
      ...validateTriggerForActivation(mergedTriggerType, mergedTriggerConfig),
      ...validateStepsForActivation(mergedSteps),
    ]
    if (issues.length > 0) {
      return NextResponse.json(
        {
          error: 'Cannot keep automation active with invalid configuration',
          issues,
        },
        { status: 400 },
      )
    }
  }

  if (Object.keys(update).length > 0) {
    const { error: updErr } = await admin
      .from('automations')
      .update(update)
      .eq('id', id)
      .eq('account_id', ctx.accountId)
    if (updErr) return NextResponse.json({ error: updErr.message }, { status: 500 })
  }

  if (Array.isArray(body.steps)) {
    const err = await replaceSteps(id, await withOwnStepIds(id, body.steps as BuilderStepInput[]))
    if (err) return NextResponse.json({ error: err }, { status: 500 })
  }

  return NextResponse.json({ ok: true })
}

/**
 * A step keeps its id across saves, so a contact waiting on it goes on from
 * there. Only ids this automation already has count; the rest are new steps.
 */
async function withOwnStepIds(
  automationId: string,
  steps: BuilderStepInput[],
): Promise<BuilderStepInput[]> {
  const { data, error } = await supabaseAdmin()
    .from('automation_steps')
    .select('id')
    .eq('automation_id', automationId)
  if (error) throw new Error(error.message)
  const own = new Set(data.map((row) => row.id as string))
  const keep = (list: BuilderStepInput[]): BuilderStepInput[] =>
    list.map((step) => {
      const id = step.id && own.delete(step.id) ? step.id : undefined
      const { yes, no } = step.branches ?? {}
      return {
        ...step,
        id,
        ...(step.branches ? { branches: { yes: keep(yes ?? []), no: keep(no ?? []) } } : {}),
      }
    })
  return keep(steps)
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params

  // Deleting an automation is a write — enforce `agent` (the service-role
  // client below bypasses the agent-gated automations_delete RLS).
  let ctx: AccountContext
  try {
    ctx = await requireRole('agent')
  } catch (err) {
    return toErrorResponse(err)
  }

  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const { data: deleted, error } = await supabaseAdmin()
    .from('automations')
    .delete()
    .eq('id', id)
    .eq('account_id', ctx.accountId)
    .select('id')
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (deleted.length === 0) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  return NextResponse.json({ ok: true })
}
