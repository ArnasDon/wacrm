'use client';

import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { InboxWorkspace } from '@/components/inbox/inbox-workspace';
import { useInboxStore } from '@/components/inbox/inbox-data-provider';
import { useAuth } from '@/hooks/use-auth';
import { useWorkspacePermissions } from '@/hooks/use-workspace-permissions';

export default function InboxLayout({ children }: { children: ReactNode }) {
  // The store belongs to one user and account and exists only with access to
  // conversations; InboxDataProvider decides both.
  const store = useInboxStore();
  const { user, accountId } = useAuth();
  const { loading } = useWorkspacePermissions();
  const t = useTranslations('Settings.permissions');
  return (
    <>
      {store ? (
        <InboxWorkspace key={store.id} store={store} />
      ) : user && accountId ? (
        <p className="p-4 text-sm text-muted-foreground" role="status">
          {t(loading ? 'loading' : 'denied')}
        </p>
      ) : (
        <div className="bg-background h-full" aria-busy="true" />
      )}
      {children}
    </>
  );
}
