// The locale numbers and money are written in. The app language is fixed at
// build time (NEXT_PUBLIC_APP_LOCALE); formatting with the runtime default
// instead showed "R$2,500" in a Portuguese build and could differ between
// server and browser (hydration mismatch). Unset keeps the runtime default.
const BY_APP_LOCALE: Record<string, string> = {
  pt: "pt-BR",
  en: "en-US",
  es: "es",
  ko: "ko-KR",
  el: "el-GR",
};

export const APP_FORMAT_LOCALE: string | undefined =
  BY_APP_LOCALE[process.env.NEXT_PUBLIC_APP_LOCALE ?? ""];
