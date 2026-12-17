'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useAuth } from '@/hooks/use-auth';
import {
  CONFIGURABLE_ROLES,
  isConfigurableRole,
  type ConfigurableRole,
  type PermissionSetting,
} from '@/lib/auth/permissions';
import { SettingsPanelHead } from './settings-panel-head';

/** Permissions that default to the owner: only the owner can delegate them. */
const OWNER_DELEGATED = new Set(['members.manage', 'contacts.export']);

export function WorkspacePermissionsPanel() {
  const t = useTranslations('Settings.permissions');
  const roleLabel = useTranslations('Settings.roles');
  const { isOwner } = useAuth();
  const [role, setRole] = useState<ConfigurableRole>('supervisor');
  const [settings, setSettings] = useState<PermissionSetting[] | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void fetch('/api/account/permissions?settings=1', {
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = (await response.json()) as {
          settings: PermissionSetting[];
        };
        if (!controller.signal.aborted) setSettings(data.settings);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, []);

  const update = async (
    setting: PermissionSetting,
    allowed: boolean | null
  ) => {
    setPending(setting.permission);
    setFailed(false);
    try {
      const response = await fetch('/api/account/permissions', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          role: setting.role,
          permission: setting.permission,
          allowed,
        }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      setSettings(
        (rows) =>
          rows?.map((row) =>
            row.role === setting.role && row.permission === setting.permission
              ? { ...row, override_allowed: allowed }
              : row
          ) ?? null
      );
      window.dispatchEvent(new Event('workspace-permissions-updated'));
    } catch {
      setFailed(true);
    } finally {
      setPending(null);
    }
  };

  return (
    <section>
      <SettingsPanelHead title={t('title')} description={t('description')} />
      <label className="flex max-w-sm items-center gap-3 text-sm">
        {t('role')}
        <select
          className="bg-background rounded-md border px-3 py-2"
          value={role}
          onChange={(event) => {
            if (isConfigurableRole(event.target.value))
              setRole(event.target.value);
          }}
        >
          {CONFIGURABLE_ROLES.map((item) => (
            <option key={item} value={item}>
              {roleLabel(item)}
            </option>
          ))}
        </select>
      </label>
      {failed && (
        <p role="alert" className="text-destructive my-3 text-sm">
          {t('failed')}
        </p>
      )}
      {!settings && !failed && (
        <p role="status" className="my-3 text-sm">
          {t('loading')}
        </p>
      )}
      {settings && (
        <div className="my-4 divide-y rounded-lg border">
          {settings
            .filter(
              (entry) =>
                entry.role === role &&
                (!entry.permission.startsWith('transcripts.') ||
                  entry.permission === 'transcripts.configure')
            )
            .map((entry) => {
              // Disabled because the owner delegates it, not because it is broken.
              const ownerOnly =
                !entry.configurable &&
                !isOwner &&
                OWNER_DELEGATED.has(entry.permission);
              const hintId = `permission-hint-${entry.permission.replace('.', '-')}`;
              return (
                <div key={entry.permission} className="px-4 py-3 text-sm">
                  <label className="flex flex-wrap items-center justify-between gap-3">
                    {t(`actions.${entry.permission.replace('.', '_')}`)}
                    <select
                      aria-describedby={ownerOnly ? hintId : undefined}
                      className="bg-background rounded-md border px-2 py-1.5"
                      value={
                        entry.override_allowed === null
                          ? 'default'
                          : String(entry.override_allowed)
                      }
                      disabled={pending !== null || !entry.configurable}
                      onChange={(event) => {
                        const mode = event.target.value;
                        void update(
                          entry,
                          mode === 'default' ? null : mode === 'true'
                        );
                      }}
                    >
                      <option value="default">
                        {t(
                          entry.default_allowed
                            ? 'defaultAllowed'
                            : 'defaultDenied'
                        )}
                      </option>
                      <option value="true">{t('allowed')}</option>
                      <option value="false">{t('deniedOption')}</option>
                    </select>
                  </label>
                  {ownerOnly && (
                    <p
                      id={hintId}
                      className="text-muted-foreground mt-1.5 text-xs"
                    >
                      {t('ownerDelegates')}
                    </p>
                  )}
                </div>
              );
            })}
        </div>
      )}
    </section>
  );
}
