/**
 * Brand — pure presentation constants and validators for per-account
 * branding (Phase 0).
 *
 * This module is intentionally isolated: it must NOT be imported from
 * `src/lib/auth/*`, `src/app/api/*`, or `src/lib/whatsapp/*`. Those
 * planes have their own I/O boundaries (SSR cookies, encryption,
 * Meta calls) and pulling presentation helpers into them would couple
 * branding display to auth/crypto. Keep this module leaf-only —
 * import it from UI hooks/components (`src/hooks/**`,
 * `src/components/**`) and nowhere else.
 *
 * All validators mirror the DB CHECK constraints added in migration
 * 040_branding.sql so client-side rejections and DB rejections speak
 * the same language. Every branding column is nullable in the DB;
 * callers must use `?? FALLBACK` (see BRAND_FALLBACK) so an account
 * with NULL branding renders exactly as it did before branding existed.
 */

import { isMode, isThemeId, type Mode, type ThemeId } from "./themes";

// ------------------------------------------------------------
// Fallbacks — effective values when the DB column is NULL.
// ------------------------------------------------------------

/**
 * Effective fallback when an account has no branding row. NULL
 * fields mean "no override — use the app's historical defaults".
 * Theme/mode fall back to the device defaults (same values the
 * localStorage boot script uses), so an account with all NULL
 * branding is visually identical to before Phase 0.
 */
export const BRAND_FALLBACK = {
  /** No custom org name — display `account.name` instead. */
  brandName: null as string | null,
  /** No custom logo — display the default MessageSquare glyph. */
  brandLogoUrl: null as string | null,
  /** No dark-mode variant — reuse brandLogoUrl or the default. */
  brandLogoDarkUrl: null as string | null,
  /** No custom favicon — keep the built-in icon.tsx. */
  brandFaviconUrl: null as string | null,
  /** No custom primary — use the theme's `--primary` token. */
  brandPrimary: null as string | null,
  /** No org theme default — keep the device/localStorage theme. */
  brandThemeId: null as ThemeId | null,
  /** No org mode default — keep the device/localStorage mode. */
  brandMode: null as Mode | null,
} as const;

// ------------------------------------------------------------
// Primary color validation
// ------------------------------------------------------------

/**
 * Brand primary color format — mirrors the DB CHECK
 * `accounts_brand_primary_format` (migration 040):
 *   `^oklch\(.*\)$|^#[0-9a-fA-F]{6}$`
 *
 * We accept either a CSS oklch(...) string or a 6-digit hex.
 * Hex is the common case for color pickers; oklch is what the
 * app's own theme tokens use (globals.css).
 */
export const BRAND_PRIMARY_RE = /^oklch\(.*\)$|^#[0-9a-fA-F]{6}$/;

export function isBrandPrimary(value: unknown): value is string {
  return typeof value === "string" && BRAND_PRIMARY_RE.test(value);
}

// ------------------------------------------------------------
// Theme / mode validators — thin wrappers over themes.ts so
// branding code doesn't need to know the theme catalog shape.
// ------------------------------------------------------------

export function isBrandThemeId(value: unknown): value is ThemeId {
  return isThemeId(value);
}

export function isBrandMode(value: unknown): value is Mode {
  return isMode(value);
}

// ------------------------------------------------------------
// URL helpers — branding assets live in the public
// `branding-logos` bucket (migration 041) and are rendered via
// getPublicUrl, so the DB stores an https URL or NULL. We only
// validate that a stored value is a non-empty https URL when it
// claims to be one; storage RLS and bucket MIME already guard
// the write path.
// ------------------------------------------------------------

export function isBrandUrl(value: unknown): value is string {
  if (typeof value !== "string" || value.trim() === "") return false;
  try {
    const u = new URL(value);
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}
