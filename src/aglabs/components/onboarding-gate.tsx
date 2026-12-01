"use client";

// AG LABS: sends admins of accounts that never finished the onboarding
// to /bem-vindo. Only in Modo Assistente; members never see it.
import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useAuth } from "@/hooks/use-auth";
import { useAssistant } from "@/aglabs/assistant/context";
import { useUiMode } from "@/aglabs/ui-mode";

export const ONBOARDING_PATH = "/bem-vindo";

export function OnboardingGate() {
  const router = useRouter();
  const pathname = usePathname();
  const { canManageMembers } = useAuth();
  const { loaded, profile } = useAssistant();
  const { uiMode } = useUiMode();

  const pending =
    loaded && canManageMembers && uiMode === "assistente" && !profile.onboardingCompletedAt;

  useEffect(() => {
    if (pending && pathname !== ONBOARDING_PATH) router.replace(ONBOARDING_PATH);
  }, [pending, pathname, router]);

  return null;
}
