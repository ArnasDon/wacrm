export function confirmationMatches(confirmation: unknown, accountName: string): boolean {
  const expected = accountName.trim();
  return typeof confirmation === "string" && expected.length > 0 && confirmation.trim() === expected;
}
