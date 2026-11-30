"use client";

import { useEffect } from "react";
import { useAuth } from "@/hooks/use-auth";
import { useTheme } from "@/hooks/use-theme";
import { isBrandMode, isBrandPrimary, isBrandThemeId } from "@/lib/brand";

/**
 * useBrand — applies per-account branding overrides after auth resolves.
 *
 * Fires only after profileLoading is false so we know the account row
 * (and its nullable brand_* columns) has been loaded. Uses the existing
 * ThemeProvider helpers (setTheme / setMode) and a direct CSS custom
 * property write for --primary. Does not touch layout.tsx's SSR boot
 * script — this is purely client-side and runs after hydration.
 *
 * All brand_* columns are nullable; NULL means "no org override — keep
 * the device/localStorage choice". So we only apply when the DB value
 * is non-null and valid; otherwise we leave the current theme/mode/
 * primary alone (which already reflects localStorage or the app defaults).
 */
export function useBrand(): void {
  const { account, profileLoading } = useAuth();
  const { theme, mode, setTheme, setMode } = useTheme();

  useEffect(() => {
    if (profileLoading) return;
    if (!account) return;

    const brandThemeId = account.brand_theme_id ?? null;
    const brandMode = account.brand_mode ?? null;
    const brandPrimary = account.brand_primary ?? null;

    if (brandThemeId && isBrandThemeId(brandThemeId) && brandThemeId !== theme) {
      setTheme(brandThemeId);
    }

    if (brandMode && isBrandMode(brandMode) && brandMode !== mode) {
      setMode(brandMode);
    }

    // Primary color override — set via inline style on <html> which
    // outranks the globals.css data-theme token without needing a
    // separate theme block. NULL removes the override so the theme
    // token shows again.
    if (typeof document !== "undefined") {
      if (brandPrimary && isBrandPrimary(brandPrimary)) {
        document.documentElement.style.setProperty("--primary", brandPrimary);
      } else {
        document.documentElement.style.removeProperty("--primary");
      }
    }
    // Only re-run when account branding changes — theme/mode/setters
    // are stable via useCallback in ThemeProvider.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profileLoading, account?.brand_theme_id, account?.brand_mode, account?.brand_primary]);
}
