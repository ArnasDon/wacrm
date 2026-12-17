import type { ReactNode } from 'react';
import { pageTitle } from '@/components/layout/route-messages';

export const generateMetadata = pageTitle('Ui.titles.resetPassword');

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
