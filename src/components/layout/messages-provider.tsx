'use client';

import { useMemo, type ReactNode } from 'react';
import { NextIntlClientProvider, useLocale, useMessages } from 'next-intl';
import { mergeMessages, type Messages } from './pick-messages';

/** Adds texts to the ones the layouts above already sent. */
export function AddMessages({ messages, children }: { messages: Messages; children: ReactNode }) {
  const locale = useLocale();
  const above = useMessages() as Messages;
  const all = useMemo(() => mergeMessages(above, messages), [above, messages]);
  return (
    <NextIntlClientProvider locale={locale} messages={all}>
      {children}
    </NextIntlClientProvider>
  );
}
