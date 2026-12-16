'use client';

import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { useWorkspacePermissions } from '@/hooks/use-workspace-permissions';
import type { WorkspacePermission } from '@/lib/auth/permissions';

export function RequireWorkspacePermission({
  permission, children,
}: {
  permission: WorkspacePermission;
  children: ReactNode;
}) {
  const { can, loading } = useWorkspacePermissions();
  const t = useTranslations('Settings.permissions');
  if (loading) return <p className="p-4 text-sm text-muted-foreground" role="status">{t('loading')}</p>;
  if (!can(permission)) return <p className="p-4 text-sm text-muted-foreground" role="status">{t('denied')}</p>;
  return children;
}
