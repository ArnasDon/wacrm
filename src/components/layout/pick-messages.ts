export interface Messages {
  [key: string]: string | Messages;
}

/** Keeps only these branches («Contacts», «Settings.roles») of the catalogue. */
export function pickMessages(messages: Messages, paths: readonly string[]): Messages {
  const picked: Messages = {};
  for (const path of paths) {
    const keys = path.split('.');
    let source: string | Messages | undefined = messages;
    for (const key of keys) source = typeof source === 'object' ? source[key] : undefined;
    if (source === undefined) continue;
    const branch = keys.reduceRight<string | Messages>((value, key) => ({ [key]: value }), source);
    Object.assign(picked, mergeMessages(picked, branch as Messages));
  }
  return picked;
}

export function mergeMessages(base: Messages, extra: Messages): Messages {
  const merged = { ...base };
  for (const [key, value] of Object.entries(extra)) {
    const current = merged[key];
    merged[key] = typeof current === 'object' && typeof value === 'object'
      ? mergeMessages(current, value)
      : value;
  }
  return merged;
}
