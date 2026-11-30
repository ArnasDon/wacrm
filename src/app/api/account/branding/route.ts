// ============================================================
// PATCH /api/account/branding
//
// Admin-only org branding update. Mirrors PATCH /api/account (rename)
// but for the 7 nullable brand_* columns added in 040.
//
// Why an API route (not direct supabase.from('accounts').update):
// - RLS already restricts to admin+ (017:633), but direct writes
//   lack rate-limit, centralized validation, and audit point.
// - Storage RLS (042) now also admin+, but the DB row write needs
//   the same admin guard server-side — defense in depth.
//
// Persists per-account (accounts.id) so all members read the same
// row via useAuth.account.brand_* (see use-brand.ts). Personal
// Appearance (localStorage wacrm.theme/mode) stays per-device for
// any role and is NOT touched here.
// ============================================================

import { NextResponse } from "next/server";

import {
  requireRole,
  toErrorResponse,
} from "@/lib/auth/account";
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from "@/lib/rate-limit";
import {
  THEME_IDS,
  MODES,
  isThemeId,
  isMode,
} from "@/lib/themes";

// Mirrors DB CHECK accounts_brand_primary_format (040:37):
// ^oklch\(.*\)$|^#[0-9a-fA-F]{6}$
const BRAND_PRIMARY_RE = /^oklch\(.*\)$|^#[0-9a-fA-F]{6}$/;

const MAX_NAME_LEN = 80;

type BrandingPayload = {
  brand_name?: unknown;
  brand_logo_url?: unknown;
  brand_logo_dark_url?: unknown;
  brand_favicon_url?: unknown;
  brand_primary?: unknown;
  brand_theme_id?: unknown;
  brand_mode?: unknown;
};

function isHttpsUrl(value: string): boolean {
  try {
    const u = new URL(value);
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

function bad(msg: string) {
  return NextResponse.json({ error: msg }, { status: 400 });
}

export async function PATCH(request: Request) {
  try {
    const ctx = await requireRole("admin");

    const limit = checkRateLimit(
      `admin:branding:${ctx.userId}`,
      RATE_LIMITS.adminAction,
    );
    if (!limit.success) return rateLimitResponse(limit);

    const body = (await request.json().catch(() => null)) as BrandingPayload | null;
    if (!body || typeof body !== "object") {
      return bad("Invalid JSON body");
    }

    // Collect only known keys — unknown keys are ignored (not error)
    // to keep forward-compat if a future client sends extra fields.
    const update: Record<string, string | null> = {};

    // brand_name — nullable TEXT, MAX 80. Empty string => null (clear).
    if ("brand_name" in body) {
      const v = body.brand_name;
      if (v !== null && typeof v !== "string") return bad("'brand_name' must be a string or null");
      if (v === null) update.brand_name = null;
      else {
        const t = v.trim();
        if (t === "") update.brand_name = null;
        else {
          if (t.length > MAX_NAME_LEN) return bad(`'brand_name' must be ${MAX_NAME_LEN} characters or fewer`);
          update.brand_name = t;
        }
      }
    }

    // URLs — nullable TEXT, must be http(s) when non-null. Empty string => null.
    for (const key of ["brand_logo_url", "brand_logo_dark_url", "brand_favicon_url"] as const) {
      if (key in body) {
        const v = body[key];
        if (v !== null && typeof v !== "string") return bad(`'${key}' must be a string or null`);
        if (v === null) update[key] = null;
        else {
          const t = (v as string).trim();
          if (t === "") update[key] = null;
          else {
            if (!isHttpsUrl(t)) return bad(`'${key}' must be a valid http(s) URL`);
            update[key] = t;
          }
        }
      }
    }

    // brand_primary — nullable, oklch(...) or #RRGGBB. Empty => null.
    if ("brand_primary" in body) {
      const v = body.brand_primary;
      if (v !== null && typeof v !== "string") return bad("'brand_primary' must be a string or null");
      if (v === null) update.brand_primary = null;
      else {
        const t = (v as string).trim();
        if (t === "") update.brand_primary = null;
        else {
          if (!BRAND_PRIMARY_RE.test(t)) return bad("'brand_primary' must be oklch(...) or #RRGGBB");
          update.brand_primary = t;
        }
      }
    }

    // brand_theme_id — nullable, must be in THEME_IDS. Empty => null.
    if ("brand_theme_id" in body) {
      const v = body.brand_theme_id;
      if (v !== null && typeof v !== "string") return bad("'brand_theme_id' must be a string or null");
      if (v === null) update.brand_theme_id = null;
      else {
        const t = (v as string).trim();
        if (t === "") update.brand_theme_id = null;
        else {
          if (!isThemeId(t)) return bad(`'brand_theme_id' must be one of: ${THEME_IDS.join(", ")}`);
          update.brand_theme_id = t;
        }
      }
    }

    // brand_mode — nullable, light|dark. Empty => null.
    if ("brand_mode" in body) {
      const v = body.brand_mode;
      if (v !== null && typeof v !== "string") return bad("'brand_mode' must be a string or null");
      if (v === null) update.brand_mode = null;
      else {
        const t = (v as string).trim();
        if (t === "") update.brand_mode = null;
        else {
          if (!isMode(t)) return bad(`'brand_mode' must be one of: ${MODES.join(", ")}`);
          update.brand_mode = t;
        }
      }
    }

    if (Object.keys(update).length === 0) {
      return bad("No branding fields provided");
    }

    const { data, error } = await ctx.supabase
      .from("accounts")
      .update(update)
      .eq("id", ctx.accountId)
      .select("id, name, brand_name, brand_logo_url, brand_logo_dark_url, brand_favicon_url, brand_primary, brand_theme_id, brand_mode")
      .single();

    if (error) {
      console.error("[PATCH /api/account/branding] update error:", error);
      // Surface CHECK violation as 400, else 500.
      if (error.code === "23514") {
        return bad(error.message);
      }
      return NextResponse.json({ error: "Failed to update branding" }, { status: 500 });
    }

    return NextResponse.json({ account: data });
  } catch (err) {
    return toErrorResponse(err);
  }
}

// GET — return current branding (any member can read). Useful for
// debugging and for clients that want to poll without loading full
// useAuth. Mirrors GET /api/account.
export async function GET() {
  try {
    const ctx = await requireRole("viewer");
    // Reuse ctx.account already loaded with brand_* (040)
    return NextResponse.json({ account: ctx.account, role: ctx.role });
  } catch (err) {
    return toErrorResponse(err);
  }
}
