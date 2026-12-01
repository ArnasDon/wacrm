"use client";

// AG LABS: on accounts connected by QR code (Evolution API), swaps
// upstream strings that describe Meta-only rules for our wording in
// src/lib/i18n/aglabs-evolution-copy.ts. Usage at the call site:
//   const t = useEvolutionCopy(useTranslations("Settings.templates"), "Settings.templates");
// Keys without an override fall through to the upstream translation.
import { useMemo } from "react";
import { createTranslator, useLocale } from "next-intl";
import { useWhatsAppProvider } from "@/hooks/use-whatsapp-provider";
import { evolutionCopyFor, lookupCopy } from "@/lib/i18n/aglabs-evolution-copy";

/* eslint-disable @typescript-eslint/no-explicit-any */
type LooseT = ((key: string, ...rest: any[]) => any) & {
  rich: (key: string, ...rest: any[]) => any;
  raw: (key: string) => any;
  markup?: unknown;
  has?: unknown;
};

export function useEvolutionCopy<T>(t: T, namespace: string): T {
  const isEvolution = useWhatsAppProvider() === "evolution";
  const locale = useLocale();

  return useMemo(() => {
    if (!isEvolution) return t;
    const copy = evolutionCopyFor(locale, namespace);
    if (!copy) return t;
    const base = t as unknown as LooseT;
    const own = createTranslator({
      locale,
      messages: { c: copy },
      namespace: "c",
    }) as unknown as LooseT;
    const has = (key: string) => lookupCopy(copy, key) !== undefined;

    const wrapped = ((key: string, ...rest: any[]) =>
      has(key) ? own(key, ...rest) : base(key, ...rest)) as LooseT;
    wrapped.rich = (key: string, ...rest: any[]) =>
      has(key) ? own.rich(key, ...rest) : base.rich(key, ...rest);
    wrapped.raw = (key: string) =>
      has(key) ? lookupCopy(copy, key) : base.raw(key);
    wrapped.markup = base.markup;
    wrapped.has = base.has;
    return wrapped as unknown as T;
  }, [t, isEvolution, locale, namespace]);
}
