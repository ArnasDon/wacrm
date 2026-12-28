import { getRequestConfig } from 'next-intl/server';
import { cookies } from 'next/headers';

const SUPPORTED_LOCALES = ['en', 'pt', 'es', 'ko', 'ur', 'ks'] as const;

export default getRequestConfig(async () => {
  const cookieStore = await cookies();
  const cookieLocale = cookieStore.get('NEXT_LOCALE')?.value;
  const configuredLocale = process.env.NEXT_PUBLIC_APP_LOCALE;
  const requestedLocale = cookieLocale || configuredLocale;
  const locale = (SUPPORTED_LOCALES as readonly string[]).includes(requestedLocale ?? '')
    ? (requestedLocale as (typeof SUPPORTED_LOCALES)[number])
    : 'en';

  let messages;
  try {
    messages = (await import(`../../messages/${locale}.json`)).default;
  } catch {
    messages = (await import('../../messages/en.json')).default;
  }

  return { locale, messages };
});
