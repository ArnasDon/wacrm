import type { AutomationDto, AutomationStepInput } from '@/lib/db/repositories/automation.repo'
import { newUuid } from '@/lib/db/schema-helpers'

export interface RawBuilderStep {
  id?: string
  step_type: string
  step_config?: Record<string, unknown>
  position?: number
  branch?: 'yes' | 'no' | null
  parent_step_id?: string | null
  children?: {
    yes?: RawBuilderStep[]
    no?: RawBuilderStep[]
  }
}

export interface NestedBuilderStep {
  id: string
  parent_step_id: string | null
  branch: 'yes' | 'no' | null
  step_type: string
  step_config: Record<string, unknown>
  position: number
  children?: { yes: NestedBuilderStep[]; no: NestedBuilderStep[] }
}

export function flattenStepsForRepo(steps: RawBuilderStep[]): AutomationStepInput[] {
  const out: AutomationStepInput[] = []
  const visit = (
    list: RawBuilderStep[],
    parentStepId: string | null,
    branch: 'yes' | 'no' | null,
  ) => {
    list.forEach((step, idx) => {
      const id = typeof step.id === 'string' && step.id.trim() ? step.id.trim() : newUuid()
      out.push({
        id,
        parentStepId,
        branch,
        stepType: step.step_type,
        stepConfig: step.step_config ?? {},
        position: typeof step.position === 'number' ? step.position : idx,
      })
      if (step.children?.yes?.length) visit(step.children.yes, id, 'yes')
      if (step.children?.no?.length) visit(step.children.no, id, 'no')
    })
  }
  visit(steps, null, null)
  return out
}

export function buildStepsTreeFromFlat(flat: AutomationDto['steps']): NestedBuilderStep[] {
  const byParent = new Map<string | null, AutomationDto['steps']>()
  for (const s of flat) {
    const key = s.parent_step_id ?? null
    const list = byParent.get(key) ?? []
    list.push(s)
    byParent.set(key, list)
  }
  const build = (parentId: string | null, branch: 'yes' | 'no' | null): NestedBuilderStep[] => {
    const items = (byParent.get(parentId) ?? [])
      .filter((s) => (branch === null ? s.branch === null : s.branch === branch))
      .sort((a, b) => a.position - b.position)
    return items.map((s) => ({
      id: s.id,
      parent_step_id: s.parent_step_id,
      branch: s.branch,
      step_type: s.step_type,
      step_config: s.step_config,
      position: s.position,
      children:
        s.step_type === 'condition'
          ? { yes: build(s.id, 'yes'), no: build(s.id, 'no') }
          : undefined,
    }))
  }
  return build(null, null)
}
