/**
 * `validateInteractivePayload` explains in English what is wrong. The person
 * never reads that text: this turns it into a code and the numbers it carries,
 * so the screen can say it in their language. An unknown text is `generic`.
 */
export type InteractiveErrorCode =
  | "payloadRequired"
  | "bodyRequired"
  | "bodyTooLong"
  | "headerTooLong"
  | "footerTooLong"
  | "noButtons"
  | "tooManyButtons"
  | "buttonNoId"
  | "buttonDuplicateId"
  | "buttonNoLabel"
  | "buttonLabelTooLong"
  | "listNoButtonLabel"
  | "listButtonLabelTooLong"
  | "noSections"
  | "tooManySections"
  | "sectionNoRows"
  | "rowNoId"
  | "rowDuplicateId"
  | "rowNoTitle"
  | "rowTitleTooLong"
  | "rowDescriptionTooLong"
  | "noRows"
  | "tooManyRows"
  | "wrongKind"
  | "generic"

const RULES: [RegExp, InteractiveErrorCode][] = [
  [/^Interactive message payload is required/, "payloadRequired"],
  [/^Interactive message body text is required/, "bodyRequired"],
  [/^Body text exceeds/, "bodyTooLong"],
  [/^Header exceeds/, "headerTooLong"],
  [/^Footer exceeds/, "footerTooLong"],
  [/^Add at least one reply button/, "noButtons"],
  [/^A reply-button message allows at most/, "tooManyButtons"],
  [/^Every button needs an id/, "buttonNoId"],
  [/^Duplicate button id/, "buttonDuplicateId"],
  [/^Every button needs a label/, "buttonNoLabel"],
  [/^Button label .* exceeds/, "buttonLabelTooLong"],
  [/^The list needs a button label/, "listNoButtonLabel"],
  [/^List button label exceeds/, "listButtonLabelTooLong"],
  [/^Add at least one list section/, "noSections"],
  [/^A list allows at most \d+ sections/, "tooManySections"],
  [/^Every list section needs rows/, "sectionNoRows"],
  [/^Every list row needs an id/, "rowNoId"],
  [/^Duplicate list row id/, "rowDuplicateId"],
  [/^Every list row needs a title/, "rowNoTitle"],
  [/^List row title .* exceeds/, "rowTitleTooLong"],
  [/^List row description exceeds/, "rowDescriptionTooLong"],
  [/^Add at least one list row/, "noRows"],
  [/^A list allows at most \d+ rows/, "tooManyRows"],
  [/^Interactive message must be/, "wrongKind"],
]

export function interactiveErrorCode(error: string): {
  code: InteractiveErrorCode
  limit?: number
} {
  const hit = RULES.find(([pattern]) => pattern.test(error))
  if (!hit) return { code: "generic" }
  // The limit is the only number that is not the person's own text.
  const limit = /(?:exceeds the |at most )(\d+)/.exec(error)?.[1]
  return { code: hit[1], ...(limit ? { limit: Number(limit) } : {}) }
}
