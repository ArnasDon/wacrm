import type { Metadata } from 'next';

import { AdminShell } from './admin-shell';

// The platform admin console lives outside the CRM: its own layout, no
// CRM sidebar. Middleware sends platform admins here after sign-in and
// keeps everyone else out.
export const metadata: Metadata = {
  title: 'Admin console',
  robots: {
    index: false,
    follow: false,
    nocache: true,
    googleBot: { index: false, follow: false, noimageindex: true },
  },
};

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return <AdminShell>{children}</AdminShell>;
}
