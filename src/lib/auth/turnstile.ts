export const TURNSTILE_SCRIPT_SRC =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

export type TurnstileAction = "signup" | "login" | "forgot-password" | "reauth";

export function turnstileSiteKey(
  value: string | undefined = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY,
): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

export function isCaptchaSatisfied(
  siteKey: string | null,
  token: string | null,
): boolean {
  return siteKey === null || token !== null;
}

export function captchaOptions(token: string | null): { captchaToken?: string } {
  return token ? { captchaToken: token } : {};
}
