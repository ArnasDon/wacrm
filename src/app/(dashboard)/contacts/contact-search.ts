/** The typed text for a LIKE pattern: `%` and `_` are looked for, not used as wildcards. */
export function escapeLike(term: string): string {
  return term.replace(/[\\%_]/g, '\\$&');
}

/**
 * PostgREST `or` filter that looks for the text in name, phone and email. The
 * value goes in quotes, so commas, parentheses and dots in it stay part of
 * the text. `*` is PostgREST's own wildcard and cannot be quoted: it matches
 * any one character instead.
 */
export function contactSearchFilter(term: string): string {
  const quoted = `"%${escapeLike(term).replace(/\*/g, '_').replace(/[\\"]/g, '\\$&')}%"`;
  return ['name', 'phone', 'email'].map((column) => `${column}.ilike.${quoted}`).join(',');
}
