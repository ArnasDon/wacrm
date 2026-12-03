// AG LABS: the locale numbers, money and dates are written in. The app's
// language is fixed at build time (NEXT_PUBLIC_APP_LOCALE); formatting with
// the browser's or server's default instead showed "R$2,500" in a
// Portuguese app and could differ between server and browser. Unset keeps
// the runtime default, as before.
const BY_APP_LOCALE: Record<string, string> = {
  pt: "pt-BR",
  en: "en-US",
  es: "es",
  ko: "ko-KR",
};

export const APP_FORMAT_LOCALE: string | undefined =
  BY_APP_LOCALE[process.env.NEXT_PUBLIC_APP_LOCALE ?? ""];
