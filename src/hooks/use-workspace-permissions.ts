'use client';

import { useCallback } from 'react';
import { useAuth } from './use-auth';
import type { WorkspacePermission } from '@/lib/auth/permissions';

export function useWorkspacePermissions() {
  const { workspacePermissions, profileLoading } = useAuth();
  const can = useCallback(
    (permission: WorkspacePermission) => workspacePermissions?.has(permission) ?? false,
    [workspacePermissions],
  );

  return { can, loading: profileLoading || workspacePermissions === null };
}
