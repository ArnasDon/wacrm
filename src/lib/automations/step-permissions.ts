import { assertAccountPermission } from '@/lib/auth/permissions-server'
import type { AccountContext } from '@/lib/auth/account'
import type { WorkspacePermission } from '@/lib/auth/permissions'
import { stepPermission } from './step-permission'

interface StepLike { step_type: string; branches?: { yes?: StepLike[]; no?: StepLike[] } }

function permissionsFor(steps: readonly StepLike[]): Set<WorkspacePermission> {
  const needed = new Set<WorkspacePermission>()
  for (const step of steps) {
    const permission = stepPermission(step?.step_type)
    if (permission) needed.add(permission)
    for (const item of permissionsFor([...(step?.branches?.yes ?? []), ...(step?.branches?.no ?? [])])) needed.add(item)
  }
  return needed
}

/** Throws ForbiddenError when the caller could not perform every step. */
export async function assertStepPermissions(ctx: AccountContext, steps: unknown): Promise<void> {
  if (!Array.isArray(steps)) return
  for (const permission of permissionsFor(steps)) await assertAccountPermission(ctx, permission)
}
