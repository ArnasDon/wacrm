const LETTER = /\p{L}\p{M}*/u;
const EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}/u;

/** The first character as a person sees it: an emoji can take several codes. */
function firstGrapheme(text: string): string {
  if (typeof Intl.Segmenter !== "function") return Array.from(text)[0] ?? "";
  const [first] = new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text);
  return first?.segment ?? "";
}

/**
 * What an avatar shows when there is no photo: the initials of the first
 * `max` words with letters, or the emoji of a name made of emoji. Decorated
 * letters ("𝒴") become plain ones. Numbers and punctuation give "#".
 */
export function initials(name: string | null | undefined, max = 1): string {
  const text = (name ?? "").normalize("NFKC").trim();
  const letters = text
    .split(/\s+/)
    .map((word) => word.match(LETTER)?.[0])
    .filter((letter) => letter !== undefined)
    .slice(0, max)
    .join("")
    .toUpperCase();
  if (letters) return letters;
  const first = firstGrapheme(text);
  return EMOJI.test(first) ? first : "#";
}
