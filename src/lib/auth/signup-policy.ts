const CLOSED_VALUES = new Set(["false", "0", "no", "off"]);

export type SignupMode = "open" | "invite" | "closed";

export function isSignupEnabled(
  value: string | undefined = process.env.SIGNUP_ENABLED,
): boolean {
  if (value === undefined) return true;
  return !CLOSED_VALUES.has(value.trim().toLowerCase());
}

export function resolveSignupMode(
  signupEnabled: boolean,
  inviteRedeemable: boolean,
): SignupMode {
  if (signupEnabled) return "open";
  return inviteRedeemable ? "invite" : "closed";
}
