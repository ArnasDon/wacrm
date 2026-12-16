'use client';

import { Suspense, useMemo, type ReactNode } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';

import { hasMinRole } from '@/lib/auth/roles';
import { useWorkspacePermissions } from '@/hooks/use-workspace-permissions';
import { WorkspacePermissionsPanel } from '@/components/settings/workspace-permissions-panel';
import { useAuth } from '@/hooks/use-auth';
import { useTheme } from '@/hooks/use-theme';
import { SettingsRail } from '@/components/settings/settings-rail';
import { SettingsOverview } from '@/components/settings/settings-overview';
import { ProfileForm } from '@/components/settings/profile-form';
import { SecurityPanel } from '@/components/settings/security-panel';
import { AppearancePanel } from '@/components/settings/appearance-panel';
import { BrandSettings } from '@/components/settings/brand-settings';
import { WhatsAppConfig } from '@/components/settings/whatsapp-config';
import { TemplateManager } from '@/components/settings/template-manager';
import { QuickRepliesManager } from '@/components/settings/quick-replies-manager';
import { FieldsAndTagsPanel } from '@/components/settings/fields-and-tags-panel';
import { DealsSettings } from '@/components/settings/deals-settings';
import { AdsSettings } from '@/components/settings/ads-settings';
import { CallsSettings } from '@/components/settings/calls-settings';
import { MembersTab } from '@/components/settings/members-tab';
import { ApiKeysSettings } from '@/components/settings/api-keys-settings';
import { ExportSettings } from '@/components/settings/export-settings';
import {
  DEFAULT_SECTION,
  resolveSection,
  SECTION_META,
  type SettingsSection,
} from '@/components/settings/settings-sections';

// `useSearchParams` opts this page out of static prerendering unless it
// sits under a Suspense boundary. Without one, the production build hits
// the "missing Suspense with CSR bailout" error and the whole page bails
// to client-side rendering — shipping a settings screen whose rail never
// wires up its click handlers. You land on the section the URL carried
// (the account-menu Settings link points at `?tab=whatsapp`) and can't
// navigate away. Mirror the login/signup split: a thin wrapper supplies
// the boundary; the inner component reads the query string.
export default function SettingsPage() {
  return (
    <Suspense fallback={null}>
      <SettingsPageInner />
    </Suspense>
  );
}

function SettingsPageInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { accountRole, defaultCurrency, isAdmin, isOwner, profileLoading } = useAuth();
  const { mode } = useTheme();
  const { can } = useWorkspacePermissions();
  const t = useTranslations('Settings');

  // The URL (`?tab=`) is the single source of truth for the active
  // section — deep-linkable, and it keeps the existing links in the
  // app sidebar/header working. Legacy tab values (tags, custom-fields)
  // resolve onto their new home; unknown/empty → the Overview landing.
  const requestedSection = resolveSection(searchParams.get('tab'));

  // The rail already hides owner-only items from non-owners, but a
  // direct/deep link (`?tab=members`) still has to be blocked here —
  // otherwise hiding the menu item would be security theater. Fails
  // closed while the role is still resolving, same as <RequireRole>,
  // and falls back to Overview rather than an error page — identical
  // to how an unknown `?tab=` value already behaves.
  const meta = SECTION_META[requestedSection];
  const available = (!meta.ownerOnly || (!profileLoading && isOwner))
    && (!meta.adminOnly || (!profileLoading && (isAdmin || isOwner)))
    && (!meta.supervisorOnly || (!profileLoading && accountRole && hasMinRole(accountRole, 'supervisor')))
    && (!meta.permissions || meta.permissions.some(can));
  const section: SettingsSection = available ? requestedSection : DEFAULT_SECTION;

  const go = (next: SettingsSection) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set('tab', next);
    router.replace(`/settings?${params.toString()}`, { scroll: false });
  };

  // Cheap, fetch-free rail hints. The Overview landing carries the
  // full live status/counts; the rail just surfaces the two that are
  // already in context.
  const hints: Partial<Record<SettingsSection, ReactNode>> = useMemo(
    () => ({
      appearance: mode.charAt(0).toUpperCase() + mode.slice(1),
      deals: defaultCurrency,
    }),
    [mode, defaultCurrency],
  );

  const panel: Record<SettingsSection, ReactNode> = {
    overview: <SettingsOverview onSelect={go} />,
    profile: <ProfileForm />,
    security: <SecurityPanel />,
    appearance: <AppearancePanel />,
    brand: <BrandSettings />,
    whatsapp: <WhatsAppConfig />,
    templates: <TemplateManager />,
    'quick-replies': <QuickRepliesManager />,
    fields: <FieldsAndTagsPanel />,
    deals: <DealsSettings />,
    ads: <AdsSettings />,
    members: <MembersTab />,
    calls: <CallsSettings />,
    permissions: <WorkspacePermissionsPanel />,
    api: <ApiKeysSettings />,
    export: <ExportSettings />,
  };

  return (
    <div>
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">
          {t('pageTitle')}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {t('pageDesc')}
        </p>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[236px_minmax(0,1fr)] lg:items-start">
        <SettingsRail active={section} onSelect={go} hints={hints} />
        <div className="min-w-0">{panel[section]}</div>
      </div>
    </div>
  );
}
