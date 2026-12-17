export interface Dictionary {
  [key: string]: string | Dictionary;
}

/**
 * Lays `overrides` over `base` branch by branch. Used to put a language over
 * English, so a key that is still missing shows English instead of its name.
 */
export function overlay(base: Dictionary, overrides: Dictionary): Dictionary {
  const merged: Dictionary = { ...base };
  for (const [key, value] of Object.entries(overrides)) {
    const current = merged[key];
    merged[key] = typeof current === 'object' && typeof value === 'object'
      ? overlay(current, value)
      : value;
  }
  return merged;
}
