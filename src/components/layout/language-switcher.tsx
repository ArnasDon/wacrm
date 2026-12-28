"use client";

import { useLocale } from "next-intl";
import { useRouter } from "next/navigation";
import { useTransition } from "react";

const LANGUAGES = [
  { value: "en", label: "English" },
  { value: "ur", label: "اردو" },
  { value: "ks", label: "کٲشُر" },
];

export function LanguageSwitcher() {
  const locale = useLocale();
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  function changeLanguage(nextLocale: string) {
    if (!LANGUAGES.some((language) => language.value === nextLocale)) return;
    document.cookie = `NEXT_LOCALE=${nextLocale}; Path=/; Max-Age=31536000; SameSite=Lax`;
    startTransition(() => router.refresh());
  }

  return (
    <label className="sr-only">
      Language
      <select
        aria-label="Language"
        value={locale}
        disabled={pending}
        onChange={(event) => changeLanguage(event.target.value)}
        className="h-8 max-w-24 rounded-md border border-input bg-background px-2 text-xs text-foreground sm:max-w-28"
      >
        {LANGUAGES.map((language) => (
          <option key={language.value} value={language.value}>{language.label}</option>
        ))}
      </select>
    </label>
  );
}
