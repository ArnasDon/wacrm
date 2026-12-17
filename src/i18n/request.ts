import { getRequestConfig } from 'next-intl/server';
import { DEFAULT_TIME_ZONE } from '@/lib/i18n/time-zone';
import { overlay, type Dictionary } from './merge';

export default getRequestConfig(async () => {
  // Read the locale from the environment, defaulting to 'en'
  const locale = process.env.NEXT_PUBLIC_APP_LOCALE || 'en';

  const english = (await import('../../messages/en.json')).default as Dictionary;
  let messages = english;
  if (locale !== 'en') {
    try {
      const own = (await import(`../../messages/${locale}.json`)).default as Dictionary;
      // Key by key, not file by file: a text not yet translated shows in
      // English instead of as its key (COV-014).
      messages = overlay(english, own);
    } catch {
      // No dictionary for this locale yet: English as a whole.
    }
  }

  return {
    locale,
    messages,
    // Without it, hours come out on the server's clock. Once the account is
    // known, AuthProvider replaces it with the account's own.
    timeZone: DEFAULT_TIME_ZONE
  };
});
