// AG LABS: the letter shown in a contact's avatar. WhatsApp names often
// start with an emoji ("🎼🎶 Ana"); taking the first UTF-16 unit split the
// emoji and showed "�". The first letter or digit wins; a name with
// none shows its first symbol whole.
const segmenter =
  typeof Intl !== "undefined" && "Segmenter" in Intl
    ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
    : null;

export function avatarInitial(name: string | null | undefined, fallback = "?"): string {
  const text = (name ?? "").trim();
  if (!text) return fallback;
  const letter = text.match(/[\p{L}\p{N}]/u);
  if (letter) return letter[0].toUpperCase();
  const first = segmenter ? segmenter.segment(text)[Symbol.iterator]().next().value?.segment : Array.from(text)[0];
  return first ?? fallback;
}

/** Up to two initials: first and last word with a letter. A phone number shows its first digit. */
export function avatarInitials(name: string | null | undefined, fallback = "?"): string {
  const words = (name ?? "").trim().split(/\s+/).map((w) => avatarInitial(w, "")).filter((c) => /\p{L}/u.test(c));
  if (words.length === 0) return avatarInitial(name, fallback);
  if (words.length === 1) return words[0];
  return words[0] + words[words.length - 1];
}
