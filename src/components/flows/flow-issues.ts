import type { ValidationIssue } from "@/lib/flows/validate";

/**
 * A problem in a flow. The validator's own text is English and internal, so
 * the screen never shows it: this gives each problem a code and the numbers
 * it carries, and `Flows.issues.<code>` says it in the person's language.
 * The cycle check below fills `code` itself.
 */
export type FlowIssueCode =
  | "name" | "entryMissing" | "noNodes" | "entryUnknown" | "duplicateKey" | "unreachable"
  | "noKeywords" | "blankKeywords" | "needsText" | "needsNext" | "unknownTarget"
  | "mediaType" | "mediaFile" | "captionTooLong" | "needsButton" | "tooManyButtons"
  | "itemNeedsId" | "duplicateId" | "itemNeedsTitle" | "itemTitleTooLong" | "itemNeedsNext"
  | "itemUnknownTarget" | "itemDescriptionTooLong" | "listButtonLabel" | "needsRow" | "tooManyRows"
  | "collectPrompt" | "varKeyMissing" | "varKeyInvalid" | "condSubject" | "condKey"
  | "condOperator" | "condValue" | "condBranch" | "condUnknownTarget" | "tagMode" | "tagMissing"
  | "unknownType" | "cycle" | "generic";

export interface FlowIssue extends ValidationIssue {
  /** Set by the editor's own checks; the validator's issues get theirs here. */
  code?: FlowIssueCode;
  params?: Record<string, string | number>;
}

const quoted = (m: string) => /"([^"]*)"/.exec(m)?.[1] ?? "";
const firstNumber = (m: string) => Number(/(\d+)/.exec(m)?.[1] ?? 0);
const limit = (m: string) => Number(/(?:exceeds|over|at most)\D*(\d+)/.exec(m)?.[1] ?? 0);

/** Message of the validator → code. Order matters: the first match wins. */
const RULES: [RegExp, FlowIssueCode, ((m: string) => Record<string, string | number>)?][] = [
  [/^Flow name is required/, "name"],
  [/^Pick an entry node/, "entryMissing"],
  [/^A flow needs at least one node/, "noNodes"],
  [/^Entry node ".*" doesn't exist/, "entryUnknown", (m) => ({ key: quoted(m) })],
  [/^Duplicate node_key/, "duplicateKey", (m) => ({ key: quoted(m) })],
  [/is unreachable from the entry node/, "unreachable", (m) => ({ key: quoted(m) })],
  [/^Keyword triggers need at least one keyword/, "noKeywords"],
  [/blank — they won't match/, "blankKeywords", (m) => ({ count: firstNumber(m) })],
  [/needs a text body/, "needsText"],
  [/^Send-media node needs a media type/, "mediaType"],
  [/^Send-media node needs a file/, "mediaFile"],
  [/^Caption exceeds/, "captionTooLong", (m) => ({ max: limit(m) })],
  [/^Send-buttons needs at least one button/, "needsButton"],
  [/^WhatsApp allows at most/, "tooManyButtons", (m) => ({ max: limit(m) })],
  [/^(Button|Row) \d+( in section \d+)? needs a reply id/, "itemNeedsId", (m) => ({ n: firstNumber(m) })],
  [/^Duplicate (button reply id|list row id)/, "duplicateId", (m) => ({ key: quoted(m) })],
  [/^(Button|Row) \d+ needs a title/, "itemNeedsTitle", (m) => ({ n: firstNumber(m) })],
  [/^(Button|Row) \d+ title (is over|exceeds)/, "itemTitleTooLong", (m) => ({ n: firstNumber(m), max: limit(m) })],
  [/^(Button|Row) \d+ needs a next node/, "itemNeedsNext", (m) => ({ n: firstNumber(m) })],
  [/^(Button|Row) \d+ points to non-existent/, "itemUnknownTarget", (m) => ({ n: firstNumber(m) })],
  [/^Row \d+ description exceeds/, "itemDescriptionTooLong", (m) => ({ n: firstNumber(m), max: limit(m) })],
  [/^Send-list needs a button label/, "listButtonLabel"],
  [/^Send-list needs at least one row/, "needsRow"],
  [/^Send-list allows at most/, "tooManyRows", (m) => ({ max: limit(m) })],
  [/^Collect-input needs a prompt/, "collectPrompt"],
  [/^Collect-input needs a var_key/, "varKeyMissing"],
  [/^var_key ".*" must be/, "varKeyInvalid"],
  [/^Condition needs a subject_key/, "condKey"],
  [/^Condition needs a subject/, "condSubject"],
  [/^Condition needs an operator/, "condOperator"],
  [/usually expects a comparison value/, "condValue"],
  [/^Condition needs a node for the "(true|false)" branch/, "condBranch", (m) => ({ branch: /"(true|false)"/.exec(m)?.[1] ?? "true" })],
  [/^Condition's ".*" points to non-existent/, "condUnknownTarget"],
  [/^Set-tag needs a mode/, "tagMode"],
  [/^Set-tag needs a tag/, "tagMissing"],
  [/^Unknown node type/, "unknownType"],
  // The "next node" family: start, message, media, collect-input, set-tag.
  [/must point to a next node/, "needsNext"],
  [/points to non-existent node/, "unknownTarget", (m) => ({ key: quoted(m) })],
];

/** The code and numbers for an issue, whichever way it was produced. */
export function flowIssueCode(issue: FlowIssue): { code: FlowIssueCode; params: Record<string, string | number> } {
  if (issue.code) return { code: issue.code, params: issue.params ?? {} };
  for (const [pattern, code, params] of RULES) {
    if (pattern.test(issue.message)) return { code, params: params?.(issue.message) ?? {} };
  }
  return { code: "generic", params: {} };
}

export type FlowTranslate = (key: string, values?: Record<string, string | number>) => string;

/** The sentence for the screen. `t` is `Flows.issues`. */
export function flowIssueText(issue: FlowIssue, t: FlowTranslate): string {
  const { code, params } = flowIssueCode(issue);
  return t(code, params);
}
