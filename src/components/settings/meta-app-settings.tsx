'use client';

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Eye, EyeOff, Copy, Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/ui/field';
import { IconButton } from '@/components/ui/icon-button';
import { statusErrorKey } from '@/lib/i18n/errors';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';

interface MetaAppState {
  configured: boolean;
  meta_app_id?: string | null;
  webhook_token?: string | null;
  has_app_secret?: boolean;
}

/**
 * Owner-only: an account's own Meta app (App ID + App Secret), so a
 * client who owns their Business Manager can connect through their
 * own app instead of the deployment-wide one behind META_APP_ID /
 * META_APP_SECRET. Rendered by whatsapp-config.tsx inside
 * `<RequireRole min="owner">` — this component assumes that gate has
 * already passed and fetches unconditionally on mount.
 *
 * See src/app/api/whatsapp/meta-app/route.ts for the endpoint this
 * talks to — GET never returns the secret itself, only whether one is
 * set, so this component never has the plaintext or ciphertext to
 * leak in the first place.
 */
export function MetaAppSettings() {
  const t = useTranslations('Settings.whatsapp.metaApp');
  const tErrors = useTranslations('Ui.errors');

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [showSecret, setShowSecret] = useState(false);
  const [state, setState] = useState<MetaAppState | null>(null);

  const [appId, setAppId] = useState('');
  const [appSecret, setAppSecret] = useState('');
  const [secretEdited, setSecretEdited] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const res = await fetch('/api/whatsapp/meta-app');
        const data = (await res.json()) as MetaAppState;
        if (cancelled) return;
        setState(data);
        setAppId(data.meta_app_id ?? '');
        setAppSecret('');
        setSecretEdited(false);
      } catch (err) {
        console.error('Failed to load Meta app settings:', err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const webhookUrl =
    typeof window !== 'undefined' && state?.webhook_token
      ? `${window.location.origin}/api/whatsapp/webhook/${state.webhook_token}`
      : '';

  function handleCopyWebhookUrl() {
    navigator.clipboard.writeText(webhookUrl);
    toast.success(t('webhookCopied'));
  }

  async function handleSave() {
    const payload: Record<string, unknown> = {
      meta_app_id: appId.trim() || null,
    };
    if (secretEdited) {
      payload.meta_app_secret = appSecret.trim() || null;
    }

    setSaving(true);
    try {
      const res = await fetch('/api/whatsapp/meta-app', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(tErrors(statusErrorKey(res.status)));
        return;
      }
      setState(data);
      setAppId(data.meta_app_id ?? '');
      setAppSecret('');
      setSecretEdited(false);
      toast.success(t('savedToast'));
    } catch (err) {
      console.error('Save Meta app error:', err);
      toast.error(tErrors('network'));
    } finally {
      setSaving(false);
    }
  }

  async function handleClear() {
    if (!confirm(t('clearConfirm'))) return;

    setClearing(true);
    try {
      const res = await fetch('/api/whatsapp/meta-app', { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) {
        toast.error(tErrors(statusErrorKey(res.status)));
        return;
      }
      setState(data);
      setAppId('');
      setAppSecret('');
      setSecretEdited(false);
      toast.success(t('clearedToast'));
    } catch (err) {
      console.error('Clear Meta app error:', err);
      toast.error(tErrors('network'));
    } finally {
      setClearing(false);
    }
  }

  if (loading) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="text-foreground">{t('title')}</CardTitle>
        </CardHeader>
        <CardContent className="flex items-center justify-center py-8">
          <Loader2 className="size-5 animate-spin text-primary" />
        </CardContent>
      </Card>
    );
  }

  if (!state?.configured) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="text-foreground">{t('title')}</CardTitle>
          <CardDescription className="text-muted-foreground">{t('description')}</CardDescription>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">{t('needsWhatsAppFirst')}</p>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-foreground">{t('title')}</CardTitle>
        <CardDescription className="text-muted-foreground">{t('description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <Field label={t('appId')} hint={t('appIdHint')} labelClassName="text-muted-foreground">
          {(control) => (
            <Input
              {...control}
              placeholder={t('appIdPlaceholder')}
              value={appId}
              onChange={(e) => setAppId(e.target.value.replace(/\D/g, ''))}
              className="bg-muted border-border text-foreground placeholder:text-muted-foreground"
            />
          )}
        </Field>

        <Field label={t('appSecret')} hint={t('appSecretHint')} labelClassName="text-muted-foreground">
          {(control) => (
          <div className="relative">
            <Input
              {...control}
              type={showSecret ? 'text' : 'password'}
              placeholder={
                state.has_app_secret ? t('appSecretPlaceholderSet') : t('appSecretPlaceholderUnset')
              }
              value={appSecret}
              onChange={(e) => {
                setAppSecret(e.target.value);
                setSecretEdited(true);
              }}
              className="bg-muted border-border text-foreground placeholder:text-muted-foreground pr-10"
            />
            <button
              type="button"
              onClick={() => setShowSecret(!showSecret)}
              aria-label={showSecret ? t('hideSecret') : t('showSecret')}
              aria-pressed={showSecret}
              className="absolute right-1 top-1/2 inline-flex size-6 -translate-y-1/2 items-center justify-center rounded text-muted-foreground transition-colors hover:text-foreground pointer-coarse:min-h-11 pointer-coarse:min-w-11"
            >
              {showSecret ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </button>
          </div>
          )}
        </Field>

        {state.webhook_token && (
          <Field label={t('webhookUrl')} hint={t('webhookUrlHint')} labelClassName="text-muted-foreground">
            {(control) => (
              <div className="flex gap-2">
                <Input
                  {...control}
                  readOnly
                  value={webhookUrl}
                  className="bg-muted border-border text-muted-foreground font-mono text-sm"
                />
                <IconButton
                  label={t('copyWebhookUrl')}
                  variant="outline"
                  size="icon"
                  onClick={handleCopyWebhookUrl}
                  className="shrink-0 border-border text-muted-foreground hover:text-foreground hover:bg-muted"
                >
                  <Copy className="size-4" />
                </IconButton>
              </div>
            )}
          </Field>
        )}

        <div className="flex flex-wrap gap-3 pt-2">
          <Button
            onClick={handleSave}
            disabled={saving}
            className="bg-primary hover:bg-primary/90 text-primary-foreground"
          >
            {saving ? (
              <>
                <Loader2 className="size-4 animate-spin" />
                {t('saving')}
              </>
            ) : (
              t('save')
            )}
          </Button>
          {(state.meta_app_id || state.has_app_secret) && (
            <Button
              variant="outline"
              onClick={handleClear}
              disabled={clearing}
              className="border-border text-muted-foreground hover:text-foreground hover:bg-muted"
            >
              {clearing ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  {t('clearing')}
                </>
              ) : (
                t('clear')
              )}
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
