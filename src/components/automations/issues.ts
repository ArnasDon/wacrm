import { interactiveErrorCode } from "@/components/interactive/interactive-errors"
import type { IssueCode as ServerIssueCode, ValidationIssue } from "@/lib/automations/validate"

/**
 * What is wrong with an automation. The server says it with a code and a path
 * (`steps[1].yes.steps[0].text`); its English text is internal and is never
 * shown. The path says where, and the screen words the code in the person's
 * language.
 */
export type IssueCode = ServerIssueCode | "generic"

export interface IssueStepRef {
  index: number
  /** Present on every ref but the last: the branch it goes down. */
  branch?: "yes" | "no"
}

export interface LocatedIssue {
  scope: "trigger" | "step" | "general"
  /** The way down to the step, for `scope: 'step'`. */
  steps: IssueStepRef[]
  field: string
  code: IssueCode
  /** Limit carried by an interactive-message error. */
  interactiveCode?: string
  limit?: number
}

interface StepShape {
  cid: string
  branches?: { yes: StepShape[]; no: StepShape[] }
}

/** Where an issue points and what it is about. */
export function locateIssue(issue: Partial<ValidationIssue>): LocatedIssue {
  const path = issue.path ?? ""
  const code: IssueCode = issue.code ?? "generic"

  if (path === "steps") return { scope: "general", steps: [], field: "steps", code }
  if (path.startsWith("trigger.")) {
    return { scope: "trigger", steps: [], field: path.slice("trigger.".length), code }
  }

  const steps: IssueStepRef[] = []
  let rest = path
  for (;;) {
    const step = /^steps\[(\d+)\]/.exec(rest)
    if (!step) break
    rest = rest.slice(step[0].length)
    const branch = /^\.(yes|no)\./.exec(rest)
    if (branch) {
      steps.push({ index: Number(step[1]), branch: branch[1] as "yes" | "no" })
      rest = rest.slice(branch[0].length)
    } else {
      steps.push({ index: Number(step[1]) })
      break
    }
  }
  if (steps.length === 0) return { scope: "general", steps: [], field: "", code: "generic" }

  const field = rest.replace(/^\./, "")
  if (code === "interactive") {
    // Which limit it broke is only in the sentence of `validateInteractivePayload`.
    const detail = interactiveErrorCode(issue.message ?? "")
    return { scope: "step", steps, field, code, interactiveCode: detail.code, limit: detail.limit }
  }
  return { scope: "step", steps, field, code }
}

/** The step a list of refs ends at, or null if the tree moved on. */
export function stepAt(steps: StepShape[], refs: IssueStepRef[]): StepShape | null {
  let list = steps
  let found: StepShape | null = null
  for (const ref of refs) {
    found = list[ref.index] ?? null
    if (!found) return null
    if (ref.branch) list = found.branches?.[ref.branch] ?? []
  }
  return found
}

export type Translate = (key: string, values?: Record<string, string | number>) => string

export interface IssueView {
  key: string
  scope: LocatedIssue["scope"]
  /** The step it belongs to, when it belongs to one. */
  cid: string | null
  field: string
  /** «Paso 2 › Sí › paso 1», empty when it is not about a step. */
  where: string
  text: string
}

/** The words for an issue, ready for the screen. `t` is `Automations.builder`, `tInteractive` is `Interactive`. */
export function describeIssues(
  issues: readonly Partial<ValidationIssue>[],
  steps: StepShape[],
  t: Translate,
  tInteractive: Translate,
  stepName: (cid: string) => string,
): IssueView[] {
  return issues.map((raw, i) => {
    const issue = locateIssue(raw)
    const step = issue.scope === "step" ? stepAt(steps, issue.steps) : null
    const where =
      issue.scope === "step"
        ? issue.steps
            .map((ref, n) =>
              ref.branch
                ? t("issues.stepInBranch", { n: ref.index + 1, branch: t(`branches.${ref.branch}`) })
                : t("issues.step", { n: ref.index + 1 }) + (n === issue.steps.length - 1 && step ? ` (${stepName(step.cid)})` : ""),
            )
            .join(" › ")
        : issue.scope === "trigger" ? t("issues.trigger") : ""
    const text =
      issue.code === "interactive"
        ? tInteractive(`errors.${issue.interactiveCode}`, { limit: issue.limit ?? 0 })
        : t(`issues.codes.${issue.code}`)
    return { key: `${i}:${raw.path ?? ""}`, scope: issue.scope, cid: step?.cid ?? null, field: issue.field, where, text }
  })
}
