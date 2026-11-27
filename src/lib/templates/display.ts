/**
 * Human-facing helpers for WhatsApp templates. Meta names are machine ids
 * (snake_case, version suffix) and bodies carry {{n}} placeholders; the UI
 * shows people words and "blanks" instead.
 */

/** "jaspers_market_plain_text_v1" -> "Jaspers market plain text". */
export function humanizeTemplateName(name: string): string {
  const words = name
    .replace(/[_-]v\d+$/i, '')
    .split(/[_-]+/)
    .filter(Boolean)
  if (words.length === 0) return name
  const text = words.join(' ').toLowerCase()
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** "en_US" -> "English (US)" in the viewer's language; falls back to the code. */
export function templateLanguageLabel(code: string | undefined, locale: string): string {
  if (!code) return ''
  const tag = code.replace('_', '-')
  try {
    const names = new Intl.DisplayNames([locale], { type: 'language' })
    return names.of(tag) ?? code
  } catch {
    return code
  }
}

export type BodyPart = { kind: 'text'; text: string } | { kind: 'blank'; key: string }

/** Split a body into plain text and {{n}} / {{name}} blanks, in order. */
export function splitTemplateBody(body: string): BodyPart[] {
  const parts: BodyPart[] = []
  const re = /\{\{\s*([^}]+?)\s*\}\}/g
  let last = 0
  for (let m = re.exec(body); m; m = re.exec(body)) {
    if (m.index > last) parts.push({ kind: 'text', text: body.slice(last, m.index) })
    parts.push({ kind: 'blank', key: m[1] })
    last = m.index + m[0].length
  }
  if (last < body.length) parts.push({ kind: 'text', text: body.slice(last) })
  return parts
}
