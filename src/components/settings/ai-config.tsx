'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Loader2, Sparkles, CheckCircle2, Trash2, Eye, EyeOff } from 'lucide-react';
import { useAuth } from '@/hooks/use-auth';
import { canEditSettings } from '@/lib/auth/roles';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { SettingsPanelHead } from './settings-panel-head';
import { ReviewLearning } from './ai-learning';
import { AiKnowledgeCard } from './ai-knowledge';
import { AiSummaryRun } from './ai-summary-run';
import { AI_PROVIDER_DEFAULT_MODEL } from '@/lib/ai/defaults';
import {
  DEFAULT_AI_ACCOUNT_SETTINGS,
  MAX_AI_CONTEXT_MESSAGES,
  MAX_AUTO_REPLIES_PER_CONVERSATION,
  isAiSummaryTimeZone,
  readAiAccountSettings,
  type AiAccountSettings,
} from '@/lib/ai/settings';
import type { AiProvider } from '@/lib/ai/types';
import type { AccountMember } from '@/types';
import { fetchAccountMembers, memberLabel } from '@/lib/account/members';
import { useTranslations } from 'next-intl';
import { useRouteError } from '@/lib/i18n/use-route-error';

const MASKED_KEY = '••••••••••••••••';

// Radix Select can't use an empty-string item value, so the "leave
// unassigned" choice gets a sentinel that maps to null in the payload.
const HANDOFF_QUEUE = '__queue__';

const PROVIDER_LABEL: Record<AiProvider, string> = {
  openai: 'OpenAI',
  anthropic: 'Anthropic (Claude)',
};

const KEY_PLACEHOLDER: Record<AiProvider, string> = {
  openai: 'sk-...',
  anthropic: 'sk-ant-...',
};

const REPLY_ATTACHMENT_SETTINGS = ['replyReadImages', 'replyReadPdfs'] as const;
const SUMMARY_SETTINGS = [
  'summaryReadImages',
  'summaryReadPdfs',
  'summaryOnClose',
  'summaryDailyEnabled',
] as const;

function newAccountSettings(): AiAccountSettings {
  return {
    ...DEFAULT_AI_ACCOUNT_SETTINGS,
    summaryTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
  };
}

function SettingToggle({
  id,
  label,
  checked,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <Label htmlFor={id}>{label}</Label>
      <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </div>
  );
}

export function AiConfig() {
  const { accountId, accountRole, profileLoading } = useAuth();
  const canEdit = accountRole ? canEditSettings(accountRole) : false;
  const canManageIntegration = accountRole === 'owner';
  const t = useTranslations('Settings.aiConfig');
  const commercial = useTranslations('AiCommercial');
  const routeError = useRouteError();

  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [removing, setRemoving] = useState(false);

  const [configured, setConfigured] = useState(false);
  const [provider, setProvider] = useState<AiProvider>('openai');
  const [model, setModel] = useState(AI_PROVIDER_DEFAULT_MODEL.openai);
  const [apiKey, setApiKey] = useState('');
  const [keyEdited, setKeyEdited] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [hasStoredKey, setHasStoredKey] = useState(false);
  const [embeddingsKey, setEmbeddingsKey] = useState('');
  const [embeddingsKeyEdited, setEmbeddingsKeyEdited] = useState(false);
  const [hasStoredEmbeddingsKey, setHasStoredEmbeddingsKey] = useState(false);
  const [systemPrompt, setSystemPrompt] = useState('');
  const [isActive, setIsActive] = useState(false);
  const [autoReplyEnabled, setAutoReplyEnabled] = useState(false);
  const [settings, setSettings] = useState(DEFAULT_AI_ACCOUNT_SETTINGS);
  // Empty string = leave unassigned (shared queue).
  const [handoffAgentId, setHandoffAgentId] = useState('');
  const [members, setMembers] = useState<AccountMember[]>([]);

  // Guard keyed on the account (not a bare boolean) so an in-place
  // account switch — ownership transfer, multi-account membership —
  // refetches instead of showing the previous account's config. Mirrors
  // the loadedAccountIdRef pattern in whatsapp-config.tsx.
  const loadedAccountIdRef = useRef<string | null>(null);
  const requestIdRef = useRef(0);

  const fetchConfig = useCallback(async () => {
    const requestId = ++requestIdRef.current;
    setLoading(true);
    setLoadFailed(false);
    try {
      const res = await fetch('/api/ai/config');
      const data = await res.json();
      if (requestId !== requestIdRef.current) return;
      if (!res.ok) {
        setLoadFailed(true);
        toast.error(routeError(res, data));
        return;
      }
      const hasConfig = data.configured === true;
      setConfigured(hasConfig);
      setProvider(hasConfig ? data.provider : 'openai');
      setModel(hasConfig ? data.model : AI_PROVIDER_DEFAULT_MODEL.openai);
      setSystemPrompt(data.system_prompt ?? '');
      setIsActive(data.is_active === true);
      setAutoReplyEnabled(data.auto_reply_enabled === true);
      setSettings(hasConfig ? readAiAccountSettings(data) : newAccountSettings());
      setHandoffAgentId(data.handoff_agent_id ?? '');
      setHasStoredKey(Boolean(data.has_key));
      setApiKey(data.has_key ? MASKED_KEY : '');
      setKeyEdited(false);
      setHasStoredEmbeddingsKey(Boolean(data.has_embeddings_key));
      setEmbeddingsKey(data.has_embeddings_key ? MASKED_KEY : '');
      setEmbeddingsKeyEdited(false);
    } catch {
      if (requestId !== requestIdRef.current) return;
      setLoadFailed(true);
      toast.error(t('loadFailed'));
    } finally {
      if (requestId === requestIdRef.current) setLoading(false);
    }
  }, [t, routeError]);

  useEffect(() => {
    if (!accountId || loadedAccountIdRef.current === accountId) return;
    loadedAccountIdRef.current = accountId;
    void fetchConfig();
    // Members populate the handoff-target picker. Best-effort — on an
    // older deployment without the endpoint the picker just shows the
    // queue option.
    void fetchAccountMembers().then(setMembers);
  }, [accountId, fetchConfig]);

  // Swap the model default when the provider changes, unless the user
  // typed a custom model.
  const handleProviderChange = (next: AiProvider) => {
    setProvider(next);
    const isDefaultModel =
      model === AI_PROVIDER_DEFAULT_MODEL.openai ||
      model === AI_PROVIDER_DEFAULT_MODEL.anthropic ||
      model.trim() === '';
    if (isDefaultModel) setModel(AI_PROVIDER_DEFAULT_MODEL[next]);
  };

  const keyPayload = () => (keyEdited ? apiKey.trim() : undefined);

  // undefined = leave unchanged; '' typed = null (clear); text = set.
  const embeddingsKeyPayload = () =>
    embeddingsKeyEdited ? embeddingsKey.trim() || null : undefined;

  const setSetting = <Key extends keyof AiAccountSettings>(
    key: Key,
    value: AiAccountSettings[Key],
  ) => setSettings((previous) => ({ ...previous, [key]: value }));

  const buildBody = () => ({
    provider,
    model: model.trim(),
    api_key: keyPayload(),
    embeddings_api_key: embeddingsKeyPayload(),
    system_prompt: systemPrompt.trim() || null,
    is_active: isActive,
    auto_reply_enabled: autoReplyEnabled,
    auto_reply_max_per_conversation: settings.autoReplyMaxPerConversation,
    auto_reply_unlimited: settings.autoReplyUnlimited,
    auto_reply_reset_hours: settings.autoReplyResetHours,
    auto_reply_resume_idle: settings.autoReplyResumeIdle,
    commercial_memory_days: settings.commercialMemoryDays,
    context_messages: settings.contextMessages,
    reply_read_images: settings.replyReadImages,
    reply_read_pdfs: settings.replyReadPdfs,
    summary_read_images: settings.summaryReadImages,
    summary_read_pdfs: settings.summaryReadPdfs,
    summary_on_close: settings.summaryOnClose,
    summary_daily_enabled: settings.summaryDailyEnabled,
    summary_daily_time: settings.summaryDailyTime || DEFAULT_AI_ACCOUNT_SETTINGS.summaryDailyTime,
    summary_time_zone: settings.summaryTimeZone.trim(),
    handoff_agent_id: handoffAgentId || null,
  });

  const handleTest = async () => {
    setTesting(true);
    try {
      const res = await fetch('/api/ai/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider,
          model: model.trim(),
          api_key: keyPayload(),
        }),
      });
      const data = await res.json();
      if (res.ok) toast.success(t('testSuccess'));
      else toast.error(routeError(res, data));
    } catch {
      toast.error(t('testNetworkError'));
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async () => {
    if (!model.trim()) {
      toast.error(t('missingModel'));
      return;
    }
    if (!configured && !keyEdited) {
      toast.error(t('missingApiKey'));
      return;
    }
    if (!isAiSummaryTimeZone(settings.summaryTimeZone.trim())) {
      toast.error(t('invalidSummaryTimeZone'));
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/ai/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildBody()),
      });
      const data = await res.json();
      if (res.ok) {
        toast.success(t('saveSuccess'));
        await fetchConfig();
      } else {
        const reason = routeError(res, data);
        toast.error(data.field === 'embeddings_api_key' ? t('embeddingsKeyFailed', { reason }) : reason);
      }
    } catch {
      toast.error(t('saveFailed'));
    } finally {
      setSaving(false);
    }
  };

  const handleRemove = async () => {
    setRemoving(true);
    try {
      const res = await fetch('/api/ai/config', { method: 'DELETE' });
      if (res.ok) {
        toast.success(t('removeSuccess'));
        setConfigured(false);
        setHasStoredKey(false);
        setApiKey('');
        setKeyEdited(false);
        setHasStoredEmbeddingsKey(false);
        setEmbeddingsKey('');
        setEmbeddingsKeyEdited(false);
        setIsActive(false);
        setAutoReplyEnabled(false);
        setSettings(newAccountSettings());
        setSystemPrompt('');
        setHandoffAgentId('');
      } else {
        const data = await res.json();
        toast.error(routeError(res, data));
      }
    } catch {
      toast.error(t('removeFailed'));
    } finally {
      setRemoving(false);
    }
  };

  if (loading || profileLoading) {
    return (
      <div className="flex items-center justify-center py-16 text-muted-foreground">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" /> {t('loading')}
      </div>
    );
  }

  if (loadFailed) {
    return (
      <div role="alert" className="space-y-3">
        <p>{t('loadFailed')}</p>
        <Button variant="outline" onClick={() => void fetchConfig()}>{t('retry')}</Button>
      </div>
    );
  }

  const disabled = !canEdit || saving;

  return (
    <div>
      <SettingsPanelHead
        title={t('title')}
        description={t('description')}
      />

      {!canEdit && (
        <p className="mb-4 rounded-md border border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
          {t('adminOnlyConfig')}
        </p>
      )}

      <div className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Sparkles className="h-4 w-4 text-primary" /> {t('providerAndKey')}
            </CardTitle>
            <CardDescription>
              {t('encryptionNotice')}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="ai-provider">{t('provider')}</Label>
                <Select
                  value={provider}
                  onValueChange={(v) => handleProviderChange(v as AiProvider)}
                  disabled={disabled || !canManageIntegration}
                >
                  <SelectTrigger id="ai-provider">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="openai">{PROVIDER_LABEL.openai}</SelectItem>
                    <SelectItem value="anthropic">
                      {PROVIDER_LABEL.anthropic}
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label htmlFor="ai-model">{t('model')}</Label>
                <Input
                  id="ai-model"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  placeholder={AI_PROVIDER_DEFAULT_MODEL[provider]}
                  disabled={disabled || !canManageIntegration}
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="ai-key">{t('apiKey')}</Label>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Input
                    id="ai-key"
                    type={showKey ? 'text' : 'password'}
                    value={apiKey}
                    onChange={(e) => {
                      setApiKey(e.target.value);
                      setKeyEdited(true);
                    }}
                    onFocus={() => {
                      if (!keyEdited && hasStoredKey) {
                        setApiKey('');
                        setKeyEdited(true);
                      }
                    }}
                    placeholder={KEY_PLACEHOLDER[provider]}
                    disabled={disabled || !canManageIntegration}
                    autoComplete="off"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((s) => !s)}
                    aria-label={commercial(showKey ? 'hideKey' : 'showKey')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    tabIndex={-1}
                  >
                    {showKey ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
                <Button
                  variant="outline"
                  onClick={handleTest}
                  disabled={disabled || testing || !canManageIntegration}
                >
                  {testing ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="mr-2 h-4 w-4" />
                  )}
                  {t('testKey')}
                </Button>
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="ai-embeddings-key">
                {t('embeddingsKey')}{' '}
                <span className="font-normal text-muted-foreground">
                  {t('optionalSemanticSearch')}
                </span>
              </Label>
              <Input
                id="ai-embeddings-key"
                type="password"
                value={embeddingsKey}
                onChange={(e) => {
                  setEmbeddingsKey(e.target.value);
                  setEmbeddingsKeyEdited(true);
                }}
                onFocus={() => {
                  if (!embeddingsKeyEdited && hasStoredEmbeddingsKey) {
                    setEmbeddingsKey('');
                    setEmbeddingsKeyEdited(true);
                  }
                }}
                placeholder="sk-... (OpenAI)"
                disabled={disabled || !canManageIntegration}
                autoComplete="off"
              />
              <p className="text-xs text-muted-foreground">
                {t('embeddingsHint', {
                  sameKeyText: provider === 'openai' ? t('sameKeyText') : '',
                })}
              </p>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t('behaviour')}</CardTitle>
            <CardDescription>
              {t('behaviourDesc')}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="ai-prompt">{t('businessContext')}</Label>
              <Textarea
                id="ai-prompt"
                value={systemPrompt}
                onChange={(e) => setSystemPrompt(e.target.value)}
                placeholder={t('promptPlaceholder')}
                rows={5}
                disabled={disabled}
              />
            </div>

            <div className="flex items-center justify-between gap-4 rounded-md border border-border p-3">
              <div>
                <p className="text-sm font-medium text-foreground">
                  {t('enableAssistant')}
                </p>
                <p className="text-xs text-muted-foreground">
                  {t('enableAssistantDesc')}
                </p>
              </div>
              <Switch
                aria-label={t('enableAssistant')}
                checked={isActive}
                onCheckedChange={setIsActive}
                disabled={disabled}
              />
            </div>

            <div className="flex items-center justify-between gap-4 rounded-md border border-border p-3">
              <div>
                <p className="text-sm font-medium text-foreground">
                  {t('autoReply')}
                </p>
                <p className="text-xs text-muted-foreground">
                  {t('autoReplyDesc')}
                </p>
              </div>
              <Switch
                aria-label={t('autoReply')}
                checked={autoReplyEnabled}
                onCheckedChange={setAutoReplyEnabled}
                disabled={disabled || !isActive}
              />
            </div>

            <div className="flex items-center justify-between gap-4">
              <div>
                <Label htmlFor="ai-max">{t('maxAutoReplies')}</Label>
                <p className="text-xs text-muted-foreground">
                  {t('maxAutoRepliesDesc')}
                </p>
              </div>
              <Input
                id="ai-max"
                type="number"
                min={1}
                max={MAX_AUTO_REPLIES_PER_CONVERSATION}
                value={settings.autoReplyMaxPerConversation}
                onChange={(e) =>
                  setSetting(
                    'autoReplyMaxPerConversation',
                    Math.min(MAX_AUTO_REPLIES_PER_CONVERSATION, Math.max(1, Math.floor(Number(e.target.value)) || 1)),
                  )
                }
                disabled={disabled || !autoReplyEnabled || settings.autoReplyUnlimited}
                className="w-20"
              />
            </div>

            <div className="space-y-3 rounded-md border p-3">
              <p className="text-xs text-muted-foreground">{commercial('scope')}</p>
              <label className="flex items-center justify-between gap-3 text-sm">
                {commercial('unlimited')}
                <Switch checked={settings.autoReplyUnlimited}
                  onCheckedChange={(value) => setSetting('autoReplyUnlimited', value)}
                  disabled={disabled || !autoReplyEnabled} />
              </label>
              <label className="flex items-center justify-between gap-3 text-sm">
                {commercial('resetHours')}
                <Input type="number" min={1} max={720} className="w-20"
                  value={settings.autoReplyResetHours}
                  onChange={(event) => setSetting('autoReplyResetHours',
                    Math.min(720, Math.max(1, Math.floor(Number(event.target.value)) || 1)))}
                  disabled={disabled || !autoReplyEnabled} />
              </label>
              <label className="flex items-center justify-between gap-3 text-sm">
                {commercial('resumeIdle')}
                <Switch checked={settings.autoReplyResumeIdle}
                  onCheckedChange={(value) => setSetting('autoReplyResumeIdle', value)}
                  disabled={disabled || !autoReplyEnabled} />
              </label>
              <label className="flex items-center justify-between gap-3 text-sm">
                {commercial('memoryDays')}
                <Input type="number" min={1} max={365} className="w-20"
                  value={settings.commercialMemoryDays}
                  onChange={(event) => setSetting('commercialMemoryDays',
                    Math.min(365, Math.max(1, Math.floor(Number(event.target.value)) || 1)))}
                  disabled={disabled} />
              </label>
            </div>

            <div className="flex items-center justify-between gap-4">
              <div>
                <Label htmlFor="ai-context-messages">{t('contextMessages')}</Label>
                <p className="text-xs text-muted-foreground">{t('contextMessagesDesc')}</p>
              </div>
              <Input
                id="ai-context-messages"
                type="number"
                min={1}
                max={MAX_AI_CONTEXT_MESSAGES}
                value={settings.contextMessages}
                onChange={(e) =>
                  setSetting(
                    'contextMessages',
                    Math.min(MAX_AI_CONTEXT_MESSAGES, Math.max(1, Math.floor(Number(e.target.value)) || 1)),
                  )
                }
                disabled={disabled}
                className="w-20"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="ai-handoff">{t('handoffTo')}</Label>
              <p className="text-xs text-muted-foreground">
                {t('handoffToDesc')}
              </p>
              <Select
                value={handoffAgentId || HANDOFF_QUEUE}
                onValueChange={(v) =>
                  setHandoffAgentId(!v || v === HANDOFF_QUEUE ? '' : v)
                }
                disabled={disabled || !autoReplyEnabled}
              >
                <SelectTrigger id="ai-handoff">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={HANDOFF_QUEUE}>
                    {t('handoffQueue')}
                  </SelectItem>
                  {members.map((m) => (
                    <SelectItem key={m.user_id} value={m.user_id}>
                      {memberLabel(m)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t('replyAttachments')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {REPLY_ATTACHMENT_SETTINGS.map((key) => (
              <SettingToggle
                key={key}
                id={`ai-${key}`}
                label={t(key)}
                checked={settings[key]}
                disabled={disabled}
                onChange={(checked) => setSetting(key, checked)}
              />
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t('summaryTitle')}</CardTitle>
            <CardDescription>{t('summaryDesc')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {SUMMARY_SETTINGS.map((key) => (
              <SettingToggle
                key={key}
                id={`ai-${key}`}
                label={t(key)}
                checked={settings[key]}
                disabled={disabled}
                onChange={(checked) => setSetting(key, checked)}
              />
            ))}
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="ai-summary-time">{t('summaryDailyTime')}</Label>
                <Input
                  id="ai-summary-time"
                  type="time"
                  value={settings.summaryDailyTime}
                  onChange={(e) => setSetting('summaryDailyTime', e.target.value)}
                  disabled={disabled}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="ai-summary-zone">{t('summaryTimeZone')}</Label>
                <Input
                  id="ai-summary-zone"
                  list="ai-summary-zone-options"
                  value={settings.summaryTimeZone}
                  onChange={(e) => setSetting('summaryTimeZone', e.target.value)}
                  disabled={disabled}
                />
                <datalist id="ai-summary-zone-options">
                  <option value="UTC" />
                  {Intl.supportedValuesOf?.('timeZone').map((zone) => (
                    <option key={zone} value={zone} />
                  ))}
                </datalist>
              </div>
            </div>
            {canEdit && <AiSummaryRun />}
          </CardContent>
        </Card>

        <ReviewLearning />
        <AiKnowledgeCard
          accountId={accountId}
          canEdit={canEdit}
          hasEmbeddingsKey={
            embeddingsKeyEdited
              ? embeddingsKey.trim().length > 0
              : hasStoredEmbeddingsKey
          }
        />

        <div className="flex items-center justify-between">
          {configured ? (
            <Button
              variant="ghost"
              onClick={handleRemove}
              disabled={!canManageIntegration || removing}
              className="text-destructive hover:text-destructive"
            >
              {removing ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Trash2 className="mr-2 h-4 w-4" />
              )}
              {t('remove')}
            </Button>
          ) : (
            <span />
          )}

          <Button onClick={handleSave} disabled={disabled}>
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {t('save')}
          </Button>
        </div>
      </div>
    </div>
  );
}
