import type { ReactNode } from 'react';
import { pageTitle } from '@/components/layout/route-messages';

export const generateMetadata = pageTitle('Automations.logs.title');

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
