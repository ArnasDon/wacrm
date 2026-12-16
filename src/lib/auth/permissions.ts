export const WORKSPACE_PERMISSIONS = [
  'conversations.read',
  'conversations.write',
  'contacts.read',
  'contacts.write',
  'contacts.export',
  'pipeline.read',
  'pipeline.write',
  'reports.read',
  'members.read',
  'members.manage',
  'calls.control',
  'calls.read_own',
  'calls.read_team',
  'transcripts.read_own',
  'transcripts.read_team',
  'transcripts.export',
  'transcripts.delete',
  'transcripts.configure',
  'learning.propose',
  'learning.approve',
  'memory.write',
] as const;

export type WorkspacePermission = (typeof WORKSPACE_PERMISSIONS)[number];

export const CONFIGURABLE_ROLES = ['viewer', 'agent', 'supervisor', 'admin'] as const;
export type ConfigurableRole = (typeof CONFIGURABLE_ROLES)[number];

export interface PermissionSetting {
  permission: WorkspacePermission;
  role: ConfigurableRole;
  default_allowed: boolean;
  override_allowed: boolean | null;
  configurable: boolean;
}

export function isWorkspacePermission(value: unknown): value is WorkspacePermission {
  return (WORKSPACE_PERMISSIONS as readonly unknown[]).includes(value);
}

export function isConfigurableRole(value: unknown): value is ConfigurableRole {
  return (CONFIGURABLE_ROLES as readonly unknown[]).includes(value);
}
