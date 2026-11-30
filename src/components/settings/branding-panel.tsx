"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Building2, Image as ImageIcon, Loader2, Palette, Trash2, Upload } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { SettingsPanelHead } from "./settings-panel-head";
import { THEMES, MODES, type ThemeId, type Mode } from "@/lib/themes";
import { BRAND_PRIMARY_RE, isBrandThemeId, isBrandMode } from "@/lib/brand";
import { buildMediaPath, deleteAccountMedia } from "@/lib/storage/upload-media";
import { cn } from "@/lib/utils";

const MAX_NAME_LEN = 80;
const MAX_BRANDING_BYTES = 4 * 1024 * 1024;
const ALLOWED_BRANDING_MIME = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/svg+xml",
]);

function extractBrandingPath(publicUrl: string | null): string | null {
  if (!publicUrl) return null;
  const marker = "/branding-logos/";
  const idx = publicUrl.indexOf(marker);
  if (idx === -1) return null;
  return publicUrl.slice(idx + marker.length);
}

export function BrandingPanel() {
  const supabase = createClient();
  const {
    account,
    accountId,
    canEditSettings,
    profileLoading,
    refreshProfile,
  } = useAuth();
  const t = useTranslations("Settings.branding");

  // Identity
  const [brandName, setBrandName] = useState("");

  // Logos — staged files + preview URLs + remove flags
  const [pendingLight, setPendingLight] = useState<File | null>(null);
  const [previewLight, setPreviewLight] = useState<string | null>(null);
  const [removeLight, setRemoveLight] = useState(false);

  const [pendingDark, setPendingDark] = useState<File | null>(null);
  const [previewDark, setPreviewDark] = useState<string | null>(null);
  const [removeDark, setRemoveDark] = useState(false);

  const [pendingFavicon, setPendingFavicon] = useState<File | null>(null);
  const [previewFavicon, setPreviewFavicon] = useState<string | null>(null);
  const [removeFavicon, setRemoveFavicon] = useState(false);

  const lightInputRef = useRef<HTMLInputElement>(null);
  const darkInputRef = useRef<HTMLInputElement>(null);
  const faviconInputRef = useRef<HTMLInputElement>(null);

  // Theme / mode / primary
  const [selectedTheme, setSelectedTheme] = useState<string | null>(null);
  const [selectedMode, setSelectedMode] = useState<string | null>(null);
  const [primaryInput, setPrimaryInput] = useState("");

  const [saving, setSaving] = useState(false);
  const hasSeededRef = useRef(false);

  // Seed from account once loaded. Guard first load against clobbering
  // user edits typed before profile finished loading (account null →
  // populated would otherwise wipe input and leave Save disabled).
  useEffect(() => {
    if (!account) return;
    const isFirstLoad = !hasSeededRef.current;
    if (isFirstLoad) {
      hasSeededRef.current = true;
      // Only overwrite a field if user hasn't already touched it
      // (still at its initial default). This preserves input typed
      // during the profileLoading window.
      if (brandName === "" && primaryInput === "" && selectedTheme === null && selectedMode === null && !pendingLight && !pendingDark && !pendingFavicon && !removeLight && !removeDark && !removeFavicon) {
        setBrandName(account.brand_name ?? "");
        setSelectedTheme(account.brand_theme_id ?? null);
        setSelectedMode(account.brand_mode ?? null);
        setPrimaryInput(account.brand_primary ?? "");
      } else {
        // User already typed before account arrived — merge: keep their
        // edits for text/theme/mode/primary, but still sync logos if
        // they haven't staged anything.
        if (brandName === "") setBrandName(account.brand_name ?? "");
        if (primaryInput === "") setPrimaryInput(account.brand_primary ?? "");
        if (selectedTheme === null && account.brand_theme_id) setSelectedTheme(account.brand_theme_id);
        if (selectedMode === null && account.brand_mode) setSelectedMode(account.brand_mode);
      }
      // Always reset staging on first load (nothing staged yet)
      setPendingLight(null);
      setPendingDark(null);
      setPendingFavicon(null);
      setRemoveLight(false);
      setRemoveDark(false);
      setRemoveFavicon(false);
      return;
    }
    // Subsequent loads are from refreshProfile after save — always
    // re-seed to the fresh DB row (intentionally clears dirty).
    setBrandName(account.brand_name ?? "");
    setSelectedTheme(account.brand_theme_id ?? null);
    setSelectedMode(account.brand_mode ?? null);
    setPrimaryInput(account.brand_primary ?? "");
    setPendingLight(null);
    setPendingDark(null);
    setPendingFavicon(null);
    setRemoveLight(false);
    setRemoveDark(false);
    setRemoveFavicon(false);
    if (previewLight) {
      URL.revokeObjectURL(previewLight);
      setPreviewLight(null);
    }
    if (previewDark) {
      URL.revokeObjectURL(previewDark);
      setPreviewDark(null);
    }
    if (previewFavicon) {
      URL.revokeObjectURL(previewFavicon);
      setPreviewFavicon(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account?.brand_name, account?.brand_logo_url, account?.brand_logo_dark_url, account?.brand_favicon_url, account?.brand_primary, account?.brand_theme_id, account?.brand_mode]);

  useEffect(() => {
    return () => {
      if (previewLight) URL.revokeObjectURL(previewLight);
      if (previewDark) URL.revokeObjectURL(previewDark);
      if (previewFavicon) URL.revokeObjectURL(previewFavicon);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const currentLightUrl = previewLight ?? (!removeLight ? (account?.brand_logo_url ?? null) : null);
  const currentDarkUrl = previewDark ?? (!removeDark ? (account?.brand_logo_dark_url ?? null) : null);
  const currentFaviconUrl = previewFavicon ?? (!removeFavicon ? (account?.brand_favicon_url ?? null) : null);

  const primaryTrimmed = primaryInput.trim();
  const primaryValid = primaryTrimmed === "" || BRAND_PRIMARY_RE.test(primaryTrimmed);
  const primaryError = !primaryValid ? t("primaryInvalid") : null;

  function validateFile(file: File): boolean {
    if (!ALLOWED_BRANDING_MIME.has(file.type)) {
      toast.error(t("unsupportedImage"), { description: t("unsupportedImageDesc") });
      return false;
    }
    if (file.size > MAX_BRANDING_BYTES) {
      toast.error(t("imageTooLarge"), { description: t("imageTooLargeDesc") });
      return false;
    }
    return true;
  }

  function onPickLight(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !validateFile(file)) return;
    if (previewLight) URL.revokeObjectURL(previewLight);
    setPendingLight(file);
    setPreviewLight(URL.createObjectURL(file));
    setRemoveLight(false);
  }
  function onPickDark(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !validateFile(file)) return;
    if (previewDark) URL.revokeObjectURL(previewDark);
    setPendingDark(file);
    setPreviewDark(URL.createObjectURL(file));
    setRemoveDark(false);
  }
  function onPickFavicon(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !validateFile(file)) return;
    if (previewFavicon) URL.revokeObjectURL(previewFavicon);
    setPendingFavicon(file);
    setPreviewFavicon(URL.createObjectURL(file));
    setRemoveFavicon(false);
  }

  const dirty =
    !!account &&
    (
      brandName.trim() !== (account.brand_name ?? "") ||
      primaryTrimmed !== (account.brand_primary ?? "") ||
      (selectedTheme ?? null) !== (account.brand_theme_id ?? null) ||
      (selectedMode ?? null) !== (account.brand_mode ?? null) ||
      pendingLight !== null ||
      pendingDark !== null ||
      pendingFavicon !== null ||
      removeLight ||
      removeDark ||
      removeFavicon
    );

  async function uploadIfNeeded(file: File | null, accountIdStr: string): Promise<string> {
    if (!file) throw new Error("No file");
    const path = buildMediaPath(accountIdStr, file.name);
    const { error } = await supabase.storage.from("branding-logos").upload(path, file, {
      cacheControl: "3600",
      upsert: false,
      contentType: file.type,
    });
    if (error) throw new Error(error.message);
    const { data } = supabase.storage.from("branding-logos").getPublicUrl(path);
    return data.publicUrl;
  }

  async function handleSave() {
    if (!accountId || !account) return;
    if (!canEditSettings) {
      toast.error(t("adminOnlyHint"));
      return;
    }
    if (brandName.trim().length > MAX_NAME_LEN) {
      toast.error(t("nameTooLong", { max: MAX_NAME_LEN }));
      return;
    }
    if (!primaryValid) {
      toast.error(primaryError!);
      return;
    }
    if (selectedTheme !== null && !isBrandThemeId(selectedTheme)) {
      toast.error(t("invalidTheme"));
      return;
    }
    if (selectedMode !== null && !isBrandMode(selectedMode)) {
      toast.error(t("invalidMode"));
      return;
    }

    setSaving(true);
    try {
      let nextLogoUrl: string | null = account.brand_logo_url ?? null;
      let nextDarkUrl: string | null = account.brand_logo_dark_url ?? null;
      let nextFaviconUrl: string | null = account.brand_favicon_url ?? null;

      // Capture old paths for best-effort GC after update
      const oldLightPath = extractBrandingPath(account.brand_logo_url);
      const oldDarkPath = extractBrandingPath(account.brand_logo_dark_url);
      const oldFaviconPath = extractBrandingPath(account.brand_favicon_url);

      if (pendingLight) {
        nextLogoUrl = await uploadIfNeeded(pendingLight, accountId);
      } else if (removeLight) {
        nextLogoUrl = null;
      }

      if (pendingDark) {
        nextDarkUrl = await uploadIfNeeded(pendingDark, accountId);
      } else if (removeDark) {
        nextDarkUrl = null;
      }

      if (pendingFavicon) {
        nextFaviconUrl = await uploadIfNeeded(pendingFavicon, accountId);
      } else if (removeFavicon) {
        nextFaviconUrl = null;
      }

      const payload: Record<string, string | null> = {
        brand_name: brandName.trim() === "" ? null : brandName.trim(),
        brand_logo_url: nextLogoUrl,
        brand_logo_dark_url: nextDarkUrl,
        brand_favicon_url: nextFaviconUrl,
        brand_primary: primaryTrimmed === "" ? null : primaryTrimmed,
        brand_theme_id: selectedTheme ?? null,
        brand_mode: selectedMode ?? null,
      };

      const res = await fetch("/api/account/branding", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        const msg = body?.error ?? `Request failed (${res.status})`;
        toast.error(t("saveFailed"), { description: msg });
        setSaving(false);
        return;
      }

      // Best-effort GC of orphaned assets (don't surface failure)
      if (removeLight && oldLightPath) deleteAccountMedia("branding-logos", oldLightPath).catch(() => {});
      if (removeDark && oldDarkPath) deleteAccountMedia("branding-logos", oldDarkPath).catch(() => {});
      if (removeFavicon && oldFaviconPath) deleteAccountMedia("branding-logos", oldFaviconPath).catch(() => {});
      // If we uploaded a new file, the old one is now orphaned — GC it too
      if (pendingLight && oldLightPath) deleteAccountMedia("branding-logos", oldLightPath).catch(() => {});
      if (pendingDark && oldDarkPath) deleteAccountMedia("branding-logos", oldDarkPath).catch(() => {});
      if (pendingFavicon && oldFaviconPath) deleteAccountMedia("branding-logos", oldFaviconPath).catch(() => {});

      await refreshProfile();
      toast.success(t("saveSuccess"));
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Unknown error";
      toast.error(t("saveFailed"), { description: msg });
    } finally {
      setSaving(false);
    }
  }

  const previewTitle = brandName.trim() || account?.brand_name?.trim() || account?.name || t("previewDefaultTitle");
  const previewLogo = previewLight ?? currentLightUrl ?? previewDark ?? currentDarkUrl ?? null;

  return (
    <section className="max-w-3xl animate-in fade-in-50 duration-200 space-y-6">
      <SettingsPanelHead title={t("title")} description={t("description")} />

      {!canEditSettings && (
        <p className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
          {t("adminOnlyHint")}
        </p>
      )}

      {/* Identity */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-foreground">
            <Building2 className="size-4 text-primary" />
            {t("identityTitle")}
          </CardTitle>
          <CardDescription>{t("identityDesc")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid gap-2">
            <Label htmlFor="brand-name" className="text-muted-foreground">{t("orgNameLabel")}</Label>
            <Input
              id="brand-name"
              value={brandName}
              onChange={(e) => setBrandName(e.target.value)}
              placeholder={account?.name ?? "Acme Inc."}
              maxLength={MAX_NAME_LEN}
              disabled={!canEditSettings || profileLoading}
            />
            <p className="text-xs text-muted-foreground">{t("orgNameHint", { max: MAX_NAME_LEN })} — {brandName.length}/{MAX_NAME_LEN}</p>
          </div>
        </CardContent>
      </Card>

      {/* Logo */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-foreground">
            <ImageIcon className="size-4 text-primary" />
            {t("logoTitle")}
          </CardTitle>
          <CardDescription>{t("logoDesc")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          {/* Light logo */}
          <div className="space-y-2">
            <Label className="text-muted-foreground">{t("lightLogoLabel")}</Label>
            <div className="flex flex-wrap items-center gap-4">
              <div className="flex h-16 w-16 items-center justify-center overflow-hidden rounded-lg border border-border bg-muted">
                {currentLightUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={currentLightUrl} alt="Light logo" className="h-full w-full object-contain p-1" />
                ) : (
                  <ImageIcon className="size-6 text-muted-foreground" />
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <input ref={lightInputRef} type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" className="hidden" onChange={onPickLight} />
                <Button type="button" variant="outline" onClick={() => lightInputRef.current?.click()} disabled={!canEditSettings || saving}>
                  <Upload className="size-4" />
                  {currentLightUrl ? t("change") : t("upload")}
                </Button>
                {currentLightUrl && (
                  <Button type="button" variant="ghost" onClick={() => {
                    if (previewLight) URL.revokeObjectURL(previewLight);
                    setPendingLight(null);
                    setPreviewLight(null);
                    setRemoveLight(true);
                  }} disabled={!canEditSettings || saving} className="text-muted-foreground hover:text-foreground">
                    <Trash2 className="size-4" />
                    {t("remove")}
                  </Button>
                )}
              </div>
            </div>
          </div>

          {/* Dark logo */}
          <div className="space-y-2">
            <Label className="text-muted-foreground">{t("darkLogoLabel")}</Label>
            <div className="flex flex-wrap items-center gap-4">
              <div className="flex h-16 w-16 items-center justify-center overflow-hidden rounded-lg border border-border bg-card">
                {currentDarkUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={currentDarkUrl} alt="Dark logo" className="h-full w-full object-contain p-1" />
                ) : (
                  <ImageIcon className="size-6 text-muted-foreground" />
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <input ref={darkInputRef} type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" className="hidden" onChange={onPickDark} />
                <Button type="button" variant="outline" onClick={() => darkInputRef.current?.click()} disabled={!canEditSettings || saving}>
                  <Upload className="size-4" />
                  {currentDarkUrl ? t("change") : t("upload")}
                </Button>
                {currentDarkUrl && (
                  <Button type="button" variant="ghost" onClick={() => {
                    if (previewDark) URL.revokeObjectURL(previewDark);
                    setPendingDark(null);
                    setPreviewDark(null);
                    setRemoveDark(true);
                  }} disabled={!canEditSettings || saving} className="text-muted-foreground hover:text-foreground">
                    <Trash2 className="size-4" />
                    {t("remove")}
                  </Button>
                )}
              </div>
            </div>
            <p className="text-xs text-muted-foreground">{t("darkLogoHint")}</p>
          </div>

          {/* Favicon */}
          <div className="space-y-2">
            <Label className="text-muted-foreground">{t("faviconLabel")}</Label>
            <div className="flex flex-wrap items-center gap-4">
              <div className="flex h-10 w-10 items-center justify-center overflow-hidden rounded-md border border-border bg-muted">
                {currentFaviconUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={currentFaviconUrl} alt="Favicon" className="h-full w-full object-contain p-1" />
                ) : (
                  <ImageIcon className="size-4 text-muted-foreground" />
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <input ref={faviconInputRef} type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" className="hidden" onChange={onPickFavicon} />
                <Button type="button" variant="outline" onClick={() => faviconInputRef.current?.click()} disabled={!canEditSettings || saving}>
                  <Upload className="size-4" />
                  {currentFaviconUrl ? t("change") : t("upload")}
                </Button>
                {currentFaviconUrl && (
                  <Button type="button" variant="ghost" onClick={() => {
                    if (previewFavicon) URL.revokeObjectURL(previewFavicon);
                    setPendingFavicon(null);
                    setPreviewFavicon(null);
                    setRemoveFavicon(true);
                  }} disabled={!canEditSettings || saving} className="text-muted-foreground hover:text-foreground">
                    <Trash2 className="size-4" />
                    {t("remove")}
                  </Button>
                )}
              </div>
            </div>
            <p className="text-xs text-muted-foreground">{t("faviconHint")}</p>
          </div>

          <p className="text-xs text-muted-foreground">{t("logoMimeHint")}</p>
        </CardContent>
      </Card>

      {/* Color / Theme */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-foreground">
            <Palette className="size-4 text-primary" />
            {t("colorThemeTitle")}
          </CardTitle>
          <CardDescription>{t("colorThemeDesc")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          {/* Theme palette */}
          <div className="space-y-3">
            <Label className="text-muted-foreground">{t("themeLabel")}</Label>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {THEMES.map((th) => (
                <button
                  key={th.id}
                  type="button"
                  onClick={() => setSelectedTheme(th.id)}
                  disabled={!canEditSettings}
                  aria-pressed={selectedTheme === th.id}
                  className={cn(
                    "flex flex-col gap-2 rounded-lg border bg-card p-3 text-left transition-colors disabled:opacity-60",
                    selectedTheme === th.id ? "border-primary/60 ring-2 ring-primary/40" : "border-border hover:bg-muted/40"
                  )}
                >
                  <span aria-hidden className="h-6 w-6 rounded-full" style={{ background: th.swatch }} />
                  <span className="text-sm font-medium text-foreground">{th.name}</span>
                  <span className="text-xs text-muted-foreground line-clamp-2">{th.tagline}</span>
                </button>
              ))}
              <button
                type="button"
                onClick={() => setSelectedTheme(null)}
                disabled={!canEditSettings}
                aria-pressed={selectedTheme === null}
                className={cn(
                  "flex flex-col items-center justify-center gap-1 rounded-lg border bg-card p-3 text-sm font-medium transition-colors disabled:opacity-60",
                  selectedTheme === null ? "border-primary/60 ring-2 ring-primary/40" : "border-border hover:bg-muted/40"
                )}
              >
                {t("useDeviceTheme")}
              </button>
            </div>
          </div>

          {/* Mode */}
          <div className="space-y-3">
            <Label className="text-muted-foreground">{t("modeLabel")}</Label>
            <div className="flex flex-wrap gap-2">
              {MODES.map((m) => (
                <Button
                  key={m}
                  type="button"
                  variant={selectedMode === m ? "default" : "outline"}
                  onClick={() => setSelectedMode(m)}
                  disabled={!canEditSettings}
                  className="capitalize"
                >
                  {m}
                </Button>
              ))}
              <Button
                type="button"
                variant={selectedMode === null ? "default" : "outline"}
                onClick={() => setSelectedMode(null)}
                disabled={!canEditSettings}
              >
                {t("useDeviceMode")}
              </Button>
            </div>
          </div>

          {/* Primary color */}
          <div className="space-y-2">
            <Label htmlFor="brand-primary" className="text-muted-foreground">{t("primaryLabel")}</Label>
            <div className="flex items-center gap-2">
              <Input
                id="brand-primary"
                value={primaryInput}
                onChange={(e) => setPrimaryInput(e.target.value)}
                placeholder="oklch(0.526 0.247 293) or #7c3aed"
                disabled={!canEditSettings || saving}
                aria-invalid={!primaryValid}
                className="max-w-md"
              />
              <input
                type="color"
                value={primaryTrimmed.startsWith("#") && BRAND_PRIMARY_RE.test(primaryTrimmed) ? primaryTrimmed : "#7c3aed"}
                onChange={(e) => setPrimaryInput(e.target.value)}
                disabled={!canEditSettings || saving}
                className="h-9 w-9 cursor-pointer rounded border border-border bg-transparent p-1 disabled:opacity-60"
                title={t("pickColor")}
              />
              {primaryTrimmed && isBrandThemeId(primaryTrimmed) ? null : null}
            </div>
            {primaryError && <p className="text-xs text-destructive">{primaryError}</p>}
            {!primaryError && <p className="text-xs text-muted-foreground">{t("primaryHint")}</p>}
            {primaryTrimmed && primaryValid && (
              <div className="flex items-center gap-2">
                <span className="h-6 w-6 rounded-full border border-border" style={{ background: primaryTrimmed }} aria-hidden />
                <span className="text-xs text-muted-foreground">{primaryTrimmed}</span>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Preview */}
      <Card>
        <CardHeader>
          <CardTitle className="text-foreground">{t("previewTitle")}</CardTitle>
          <CardDescription>{t("previewDesc")}</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="overflow-hidden rounded-lg border border-border">
            {/* Mock header */}
            <div className="flex h-10 items-center gap-2 border-b border-border bg-card px-3">
              <div className="flex h-6 w-6 items-center justify-center rounded bg-primary text-primary-foreground">
                {previewLogo ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={previewLogo} alt="preview logo" className="h-5 w-5 object-contain rounded" />
                ) : (
                  <span className="text-[10px] font-bold">W</span>
                )}
              </div>
              <span className="text-sm font-semibold text-foreground truncate">{previewTitle}</span>
              <span className="ml-auto h-2 w-12 rounded-full" style={{ background: primaryTrimmed && primaryValid ? primaryTrimmed : "var(--primary)" }} aria-hidden />
            </div>
            {/* Mock sidebar */}
            <div className="flex">
              <div className="w-28 border-r border-border bg-card p-2">
                <div className="flex items-center gap-1.5">
                  <div className="h-5 w-5 rounded bg-primary" style={{ background: primaryTrimmed && primaryValid ? primaryTrimmed : undefined }} />
                  <span className="text-[11px] font-medium text-foreground truncate">{previewTitle}</span>
                </div>
                <div className="mt-3 space-y-1">
                  <div className="h-6 rounded bg-primary/10 text-[10px] leading-6 px-2 text-primary">{t("previewInbox")}</div>
                  <div className="h-6 rounded px-2 text-[10px] leading-6 text-muted-foreground">{t("previewContacts")}</div>
                </div>
              </div>
              <div className="flex-1 bg-muted/30 p-3">
                <div className="h-16 rounded-lg border border-border bg-card p-2">
                  <p className="text-xs text-muted-foreground">{t("previewBody")}</p>
                </div>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="flex flex-col items-end gap-2">
        {(() => {
          const disabledReason = !canEditSettings
            ? t("adminOnlyHint")
            : profileLoading || !account
              ? "Loading account…"
              : !primaryValid
                ? primaryError
                : !dirty
                  ? "No changes to save — edit name, logos, or theme"
                  : null;
          return disabledReason ? (
            <p className="text-xs text-muted-foreground">{disabledReason}</p>
          ) : null;
        })()}
        <Button onClick={handleSave} disabled={!canEditSettings || saving || !dirty || !primaryValid || profileLoading || !account} className="bg-primary text-primary-foreground hover:bg-primary/90" title={!canEditSettings ? t("adminOnlyHint") : !primaryValid ? (primaryError ?? "") : !dirty ? "No changes" : ""}>
          {saving ? (
            <>
              <Loader2 className="size-4 animate-spin" />
              {t("saving")}
            </>
          ) : (
            t("save")
          )}
        </Button>
      </div>
    </section>
  );
}
