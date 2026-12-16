'use client';

import { useState, type ReactNode } from 'react';
import { useAuth } from '@/hooks/use-auth';
import { useTranslations } from 'next-intl';
import { useWorkspacePermissions } from '@/hooks/use-workspace-permissions';
import { InboxWorkspace } from '@/components/inbox/inbox-workspace';

function AuthorizedInbox({ hasResolvedAccount }: { hasResolvedAccount: boolean }) {
  const { can, loading } = useWorkspacePermissions();
  const t = useTranslations('Settings.permissions');
  const [allowed, setAllowed] = useState(false);
  const access = can('conversations.read');
  // Keep an already-authorized workspace during transient auth refreshes.
  // This component is keyed by the user and account in the layout below.
  if (hasResolvedAccount && allowed !== access) setAllowed(access);
  if (allowed) return <InboxWorkspace />;
  return <p className="p-4 text-sm text-muted-foreground" role="status">{t(loading ? 'loading' : 'denied')}</p>;
}

export default function InboxLayout({ children }: { children: ReactNode }) {
  const { user, accountId, loading } = useAuth();
  const resolvedScope = user && accountId ? `${user.id}:${accountId}` : null;
  const [scope, setScope] = useState<string | null>(resolvedScope);
  // A transient profile/session refresh must not discard the workspace.
  // A confirmed account change/sign-out must discard its private cache.
  if (user && scope && !resolvedScope && !scope.startsWith(`${user.id}:`)) setScope(null);
  if (resolvedScope && resolvedScope !== scope) setScope(resolvedScope);
  if (!user && !loading && scope) setScope(null);
  return (
    <>
      {scope ? (
        <AuthorizedInbox key={scope} hasResolvedAccount={resolvedScope === scope} />
      ) : (
        <div className="bg-background h-full" aria-busy="true" />
      )}
      {children}
    </>
  );
}
