'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Building2, Loader2, Trash2, Upload } from 'lucide-react';

import { useAuth } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { SettingsPanelHead } from './settings-panel-head';

const MAX_NAME_LEN = 80;
const MAX_LOGO_BYTES = 1024 * 1024;
const LOGO_ACCEPT = 'image/png,image/jpeg,image/webp';

/**
 * Settings → Business profile: the account's business name and logo,
 * shown in the sidebar for every member and on team invites.
 * Admins and owners can change them; everyone else sees them read-only.
 */
export function BusinessProfileSettings() {
  const t = useTranslations('Settings.business');
  const { account, canEditSettings, refreshProfile } = useAuth();

  const [name, setName] = useState(account?.name ?? '');
  const [savingName, setSavingName] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [removing, setRemoving] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  // Follow the account once it loads (or after a save elsewhere).
  useEffect(() => {
    setName(account?.name ?? '');
  }, [account?.name]);

  const trimmed = name.trim();
  const nameChanged = trimmed !== (account?.name ?? '');

  async function saveName() {
    if (!trimmed) {
      toast.error(t('nameRequired'));
      return;
    }
    setSavingName(true);
    try {
      const res = await fetch('/api/account', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: trimmed }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error || t('saveFailed'));
        return;
      }
      toast.success(t('nameSaved'));
      await refreshProfile();
    } catch {
      toast.error(t('saveFailed'));
    } finally {
      setSavingName(false);
    }
  }

  async function uploadLogo(file: File) {
    if (file.size > MAX_LOGO_BYTES) {
      toast.error(t('logoTooLarge'));
      return;
    }
    setUploading(true);
    try {
      const body = new FormData();
      body.append('file', file);
      const res = await fetch('/api/account/logo', { method: 'POST', body });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error || t('logoFailed'));
        return;
      }
      toast.success(t('logoSaved'));
      await refreshProfile();
    } catch {
      toast.error(t('logoFailed'));
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  async function removeLogo() {
    setRemoving(true);
    try {
      const res = await fetch('/api/account/logo', { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error || t('logoFailed'));
        return;
      }
      toast.success(t('logoRemoved'));
      await refreshProfile();
    } catch {
      toast.error(t('logoFailed'));
    } finally {
      setRemoving(false);
    }
  }

  const logo = account?.logo_url ?? null;

  return (
    <section className="animate-in fade-in-50 duration-200">
      <SettingsPanelHead title={t('title')} description={t('description')} />
      <div className="space-y-6">
        {!canEditSettings && (
          <p className="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
            {t('readOnly')}
          </p>
        )}

        <Card>
          <CardHeader>
            <CardTitle className="text-foreground">{t('logoTitle')}</CardTitle>
            <CardDescription className="text-muted-foreground">{t('logoDesc')}</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex flex-wrap items-center gap-5">
              <div className="flex size-20 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-border bg-muted">
                {logo ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={logo} alt={t('logoAlt')} className="size-full object-contain" />
                ) : (
                  <Building2 className="size-8 text-muted-foreground" />
                )}
              </div>
              {canEditSettings && (
                <div className="flex flex-col gap-2">
                  <input
                    ref={fileRef}
                    type="file"
                    accept={LOGO_ACCEPT}
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void uploadLogo(file);
                    }}
                  />
                  <div className="flex flex-wrap gap-2">
                    <Button
                      onClick={() => fileRef.current?.click()}
                      disabled={uploading || removing}
                      className="bg-primary text-primary-foreground hover:bg-primary/90"
                    >
                      {uploading ? (
                        <Loader2 className="size-4 animate-spin" />
                      ) : (
                        <Upload className="size-4" />
                      )}
                      {logo ? t('replaceLogo') : t('uploadLogo')}
                    </Button>
                    {logo && (
                      <Button
                        variant="outline"
                        onClick={() => void removeLogo()}
                        disabled={uploading || removing}
                        className="border-border text-muted-foreground hover:bg-muted hover:text-foreground"
                      >
                        {removing ? (
                          <Loader2 className="size-4 animate-spin" />
                        ) : (
                          <Trash2 className="size-4" />
                        )}
                        {t('removeLogo')}
                      </Button>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground">{t('logoHint')}</p>
                </div>
              )}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-foreground">{t('nameTitle')}</CardTitle>
            <CardDescription className="text-muted-foreground">{t('nameDesc')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="space-y-2">
              <Label htmlFor="business-name" className="text-muted-foreground">
                {t('nameLabel')}
              </Label>
              <Input
                id="business-name"
                value={name}
                maxLength={MAX_NAME_LEN}
                disabled={!canEditSettings}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && nameChanged && !savingName) void saveName();
                }}
                className="max-w-md border-border bg-muted text-foreground"
              />
            </div>
            {canEditSettings && (
              <Button
                onClick={() => void saveName()}
                disabled={!nameChanged || savingName}
                className="bg-primary text-primary-foreground hover:bg-primary/90"
              >
                {savingName && <Loader2 className="size-4 animate-spin" />}
                {t('saveName')}
              </Button>
            )}
          </CardContent>
        </Card>
      </div>
    </section>
  );
}
