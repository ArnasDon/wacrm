"use client";

// AG LABS: interface mode. "assistente" (default) is our lean, AI-first
// UI; "avancado" is the upstream wacrm UI, left untouched so upstream
// syncs stay conflict-free. Device-scoped, like the upstream theme.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ModeSplash } from "@/aglabs/components/mode-splash";
import "@/aglabs/aglabs.css";

export type UiMode = "assistente" | "avancado";
export const UI_MODE_KEY = "aglabs-ui-mode";
export const DEFAULT_UI_MODE: UiMode = "assistente";
/** Landing page of each mode. */
export const HOME_OF: Record<UiMode, string> = {
  assistente: "/inicio",
  avancado: "/dashboard",
};

const isUiMode = (v: unknown): v is UiMode =>
  v === "assistente" || v === "avancado";

interface UiModeValue {
  uiMode: UiMode;
  switchUiMode: (next?: UiMode) => void;
}

const Ctx = createContext<UiModeValue>({
  uiMode: DEFAULT_UI_MODE,
  switchUiMode: () => {},
});

function readMode(): UiMode {
  try {
    const v = localStorage.getItem(UI_MODE_KEY);
    if (isUiMode(v)) return v;
  } catch {
    // private browsing
  }
  return DEFAULT_UI_MODE;
}

const CHANGE = "aglabs-ui-mode-change";
function subscribe(cb: () => void) {
  window.addEventListener("storage", cb);
  window.addEventListener(CHANGE, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(CHANGE, cb);
  };
}

function writeMode(mode: UiMode) {
  try {
    localStorage.setItem(UI_MODE_KEY, mode);
  } catch {
    // ignore
  }
  window.dispatchEvent(new Event(CHANGE));
}

export function UiModeProvider({ children }: { children: ReactNode }) {
  // null on the server and during hydration: no redirect until the
  // stored mode is known.
  const stored = useSyncExternalStore<UiMode | null>(subscribe, readMode, () => null);
  const ready = stored !== null;
  const uiMode: UiMode = stored ?? DEFAULT_UI_MODE;
  const [splash, setSplash] = useState<UiMode | null>(null);
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();

  // In Assistente mode the upstream dashboard is the "Visão geral"
  // page, reached explicitly with ?visao=geral; plain /dashboard (the
  // upstream landing after login) goes to the Início page instead.
  useEffect(() => {
    if (ready && uiMode === "assistente" && pathname === "/dashboard" && !params.has("visao")) {
      router.replace(HOME_OF.assistente);
    }
  }, [ready, uiMode, pathname, params, router]);

  const switchUiMode = useCallback(
    (next?: UiMode) => {
      const target = next ?? (uiMode === "assistente" ? "avancado" : "assistente");
      if (target === uiMode) return;
      setSplash(target);
      window.setTimeout(() => {
        writeMode(target);
        router.push(HOME_OF[target]);
      }, 650);
      window.setTimeout(() => setSplash(null), 1400);
    },
    [uiMode, router],
  );

  return (
    <Ctx.Provider value={{ uiMode, switchUiMode }}>
      {children}
      {splash && <ModeSplash mode={splash} />}
    </Ctx.Provider>
  );
}

export const useUiMode = () => useContext(Ctx);
