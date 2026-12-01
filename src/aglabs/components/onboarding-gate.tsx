"use client";

// AG LABS: onboarding entry (#36). Admins of an account that never
// finished it are sent from Início to /bem-vindo, never from other
// screens or direct links, so accounts already in use keep working.
// "Fazer depois" snoozes the redirect in this browser; Início then shows
// a card to finish it.
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useAuth } from "@/hooks/use-auth";
import { useAssistant } from "@/aglabs/assistant/context";
import { useUiMode } from "@/aglabs/ui-mode";

export const ONBOARDING_PATH = "/bem-vindo";
const LATER_EVENT = "aglabs-onboarding-later";

function laterKey(accountId: string) {
  return `aglabs-onboarding-later:${accountId}`;
}

function subscribe(cb: () => void) {
  window.addEventListener("storage", cb);
  window.addEventListener(LATER_EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(LATER_EVENT, cb);
  };
}

/** Whether the onboarding is pending for this admin, and how to snooze it. */
export function useOnboardingStatus() {
  const { accountId, canManageMembers } = useAuth();
  const { loaded, profile } = useAssistant();
  const snoozed = useSyncExternalStore(
    subscribe,
    () => {
      if (!accountId) return false;
      try {
        return localStorage.getItem(laterKey(accountId)) === "1";
      } catch {
        return false;
      }
    },
    () => false
  );
  const pending = loaded && canManageMembers && !profile.onboardingCompletedAt;
  const later = useCallback(() => {
    if (!accountId) return;
    try {
      localStorage.setItem(laterKey(accountId), "1");
    } catch {
      // private browsing: the redirect may come back next time
    }
    window.dispatchEvent(new Event(LATER_EVENT));
  }, [accountId]);
  return { loaded, pending, snoozed, later };
}

export function OnboardingGate() {
  const router = useRouter();
  const pathname = usePathname();
  const { uiMode } = useUiMode();
  const { pending, snoozed } = useOnboardingStatus();

  useEffect(() => {
    if (pending && !snoozed && uiMode === "assistente" && pathname === "/inicio") {
      router.replace(ONBOARDING_PATH);
    }
  }, [pending, snoozed, uiMode, pathname, router]);

  return null;
}
