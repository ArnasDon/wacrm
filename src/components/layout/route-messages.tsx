import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { getMessages, getTranslations } from 'next-intl/server';
import { AddMessages } from './messages-provider';
import { pickMessages, type Messages } from './pick-messages';
import { SECTIONS, type SectionId } from './sections';

// Server only. Each layout sends the texts of its own screens instead of the
// whole catalogue (PERF-008). route-messages.test.ts follows the imports of
// every screen and fails if it uses a text its layouts do not send.

export async function RouteMessages({ paths, children }: {
  paths: readonly string[];
  children: ReactNode;
}) {
  const messages = pickMessages((await getMessages()) as Messages, paths);
  return <AddMessages messages={messages}>{children}</AddMessages>;
}

/** `export default sectionLayout('contacts')` in the section's layout.tsx. */
export function sectionLayout(id: SectionId) {
  return function SectionLayout({ children }: { children: ReactNode }) {
    return <RouteMessages paths={SECTIONS[id].messages}>{children}</RouteMessages>;
  };
}

/**
 * Window title from a full message key; the layout above adds the brand:
 * `export const generateMetadata = pageTitle('Broadcasts.new.title')`.
 */
export function pageTitle(key: string) {
  return async (): Promise<Metadata> => {
    const t = await getTranslations();
    return { title: t(key) };
  };
}

/** `export const generateMetadata = sectionTitle('contacts')`. */
export const sectionTitle = (id: SectionId) => pageTitle(`Sidebar.${SECTIONS[id].label}`);
