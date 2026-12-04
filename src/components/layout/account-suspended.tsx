"use client";

import { useTranslations } from "next-intl";
import { Ban, LogOut } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";

/**
 * Full-screen notice for members of an account the platform admin has
 * suspended (migration 063). The database already refuses every read and
 * write for them, so the normal app would only show empty pages and
 * failed saves.
 */
export function AccountSuspended() {
  const t = useTranslations("AccountSuspended");
  const { suspension, signOut, profile } = useAuth();

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-6">
      <div className="w-full max-w-md rounded-xl border border-border bg-card p-8 text-center shadow-sm">
        <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-red-500/10">
          <Ban className="size-6 text-red-500" />
        </div>
        <h1 className="mt-4 text-xl font-semibold text-foreground">{t("title")}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{t("body")}</p>
        {suspension?.reason && (
          <p className="mt-4 rounded-md bg-muted px-3 py-2 text-sm text-foreground">
            {t("reason", { reason: suspension.reason })}
          </p>
        )}
        {profile?.email && (
          <p className="mt-4 text-xs text-muted-foreground">
            {t("signedInAs", { email: profile.email })}
          </p>
        )}
        <Button variant="outline" className="mt-6" onClick={() => void signOut()}>
          <LogOut className="size-4" />
          {t("signOut")}
        </Button>
      </div>
    </div>
  );
}
