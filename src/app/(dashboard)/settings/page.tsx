'use client';

import { Suspense, useMemo, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';

import { hasMinRole } from '@/lib/auth/roles';
import { useWorkspacePermissions } from '@/hooks/use-workspace-permissions';
import { useAuth } from '@/hooks/use-auth';
import { useTheme } from '@/hooks/use-theme';
import { SettingsRail } from '@/components/settings/settings-rail';
import { SettingsOverview } from '@/components/settings/settings-overview';
import {
  DEFAULT_SECTION,
  resolveSection,
  SECTION_META,
  type SettingsSection,
} from '@/components/settings/settings-sections';

// Each section downloads when it is opened (PERF-008). Only the landing page and
// the rail come with the screen.
const loading = () => <PanelLoading />;
const WorkspacePermissionsPanel = dynamic(
  () => import('@/components/settings/workspace-permissions-panel').then((m) => m.WorkspacePermissionsPanel),
  { loading },
);
const ProfileForm = dynamic(
  () => import('@/components/settings/profile-form').then((m) => m.ProfileForm),
  { loading },
);
const SecurityPanel = dynamic(
  () => import('@/components/settings/security-panel').then((m) => m.SecurityPanel),
  { loading },
);
const AppearancePanel = dynamic(
  () => import('@/components/settings/appearance-panel').then((m) => m.AppearancePanel),
  { loading },
);
const BrandSettings = dynamic(
  () => import('@/components/settings/brand-settings').then((m) => m.BrandSettings),
  { loading },
);
const WhatsAppConfig = dynamic(
  () => import('@/components/settings/whatsapp-config').then((m) => m.WhatsAppConfig),
  { loading },
);
const TemplateManager = dynamic(
  () => import('@/components/settings/template-manager').then((m) => m.TemplateManager),
  { loading },
);
const QuickRepliesManager = dynamic(
  () => import('@/components/settings/quick-replies-manager').then((m) => m.QuickRepliesManager),
  { loading },
);
const FieldsAndTagsPanel = dynamic(
  () => import('@/components/settings/fields-and-tags-panel').then((m) => m.FieldsAndTagsPanel),
  { loading },
);
const DealsSettings = dynamic(
  () => import('@/components/settings/deals-settings').then((m) => m.DealsSettings),
  { loading },
);
const AdsSettings = dynamic(
  () => import('@/components/settings/ads-settings').then((m) => m.AdsSettings),
  { loading },
);
const CallsSettings = dynamic(
  () => import('@/components/settings/calls-settings').then((m) => m.CallsSettings),
  { loading },
);
const MembersTab = dynamic(
  () => import('@/components/settings/members-tab').then((m) => m.MembersTab),
  { loading },
);
const ApiKeysSettings = dynamic(
  () => import('@/components/settings/api-keys-settings').then((m) => m.ApiKeysSettings),
  { loading },
);
const ExportSettings = dynamic(
  () => import('@/components/settings/export-settings').then((m) => m.ExportSettings),
  { loading },
);

function PanelLoading() {
  const t = useTranslations('Ui');
  return (
    <p role="status" className="motion-late text-sm text-muted-foreground">
      {t('loading')}
    </p>
  );
}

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
  const tMobile = useTranslations('Mobile');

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
      appearance: tMobile(mode),
      deals: defaultCurrency,
    }),
    [mode, defaultCurrency, tMobile],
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
