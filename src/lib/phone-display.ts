/** Show international numbers with a leading "+". Short/local values are left as typed. */
export function formatPhone(phone: string | null | undefined): string {
  const raw = phone?.trim() ?? "";
  if (!raw || raw.startsWith("+")) return raw;
  const digits = raw.replace(/\D/g, "");
  return digits.length >= 11 && !digits.startsWith("0") ? `+${digits}` : raw;
}

/** True when the query looks like a number and its digits occur in the phone. */
export function phoneMatches(phone: string | null | undefined, query: string): boolean {
  if (!/^\+?[\d\s()-]+$/.test(query.trim())) return false;
  const q = query.replace(/\D/g, "");
  return q !== "" && (phone ?? "").replace(/\D/g, "").includes(q);
}
