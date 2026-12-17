import type { ValidationIssue } from "@/lib/flows/validate";

/**
 * A problem in a flow. The validator's own text is English and internal, so
 * the screen never shows it: `Flows.issues.<code>` says it in the person's
 * language, with the numbers the issue carries.
 */
export type FlowIssue = ValidationIssue;

export type FlowTranslate = (key: string, values?: Record<string, string | number>) => string;

/** The sentence for the screen. `t` is `Flows.issues`. */
export function flowIssueText(issue: FlowIssue, t: FlowTranslate): string {
  return t(issue.code, issue.params ?? {});
}
