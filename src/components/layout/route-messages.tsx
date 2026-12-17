import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { getMessages, getTranslations } from 'next-intl/server';
import { buildBrandMetadata } from '@/lib/branding/brand';
import { getBrand } from '@/lib/branding/server';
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
export function sectionTitle(id: SectionId) {
  return async (): Promise<Metadata> => {
    const [t, brand] = await Promise.all([getTranslations('Sidebar'), getBrand()]);
    // Next drops the template of the layout above once a title is set here:
    // repeat it so the screens inside the section keep the brand.
    return { title: { default: t(SECTIONS[id].label), template: buildBrandMetadata(brand).title.template } };
  };
}
