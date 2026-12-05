'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  Loader2,
  Sparkles,
  CheckCircle2,
  Trash2,
  Eye,
  EyeOff,
  Database,
  AlertTriangle,
} from 'lucide-react';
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
import { AiKnowledgeCard } from './ai-knowledge';
import {
  AI_PROVIDER_DEFAULT_MODEL,
  EMBEDDING_PROVIDER_DEFAULT_MODEL,
} from '@/lib/ai/defaults';
import {
  NVIDIA_NIM_BASE_URL,
  canReuseChatCredentials,
  isNvidiaBaseUrl,
  normalizeOpenAiBaseUrl,
} from '@/lib/ai/base-url';
import {
  EMBEDDING_DIMENSIONS,
  type AiProvider,
  type EmbeddingProvider,
} from '@/lib/ai/types';
import type { AccountMember } from '@/types';
import { fetchAccountMembers, memberLabel } from '@/lib/account/members';
import { useTranslations } from 'next-intl';

const MASKED_KEY = '••••••••••••••••';

// Radix Select can't use an empty-string item value, so the "leave
// unassigned" choice gets a sentinel that maps to null in the payload.
const HANDOFF_QUEUE = '__queue__';

type ProviderPreset = 'openai' | 'anthropic' | 'nvidia' | 'openai_compatible';

const PRESET_LABEL: Record<ProviderPreset, string> = {
  openai: 'OpenAI',
  anthropic: 'Anthropic (Claude)',
  nvidia: 'NVIDIA NIM',
  openai_compatible: 'OpenAI-compatible (Custom)',
};

const EMBEDDING_PRESET_LABEL: Record<EmbeddingProvider, string> = {
  openai: 'OpenAI',
  nvidia: 'NVIDIA NIM',
  openai_compatible: 'OpenAI-compatible (Custom)',
};

const PRESET_DEFAULT_MODEL: Record<ProviderPreset, string> = {
  openai: AI_PROVIDER_DEFAULT_MODEL.openai,
  anthropic: AI_PROVIDER_DEFAULT_MODEL.anthropic,
  nvidia: 'meta/llama-3.3-70b-instruct',
  openai_compatible: 'meta/llama-3.3-70b-instruct',
};

const KEY_PLACEHOLDER: Record<ProviderPreset, string> = {
  openai: 'sk-...',
  anthropic: 'sk-ant-...',
  nvidia: 'nvapi-...',
  openai_compatible: 'sk-...',
};

const EMBEDDING_KEY_PLACEHOLDER: Record<EmbeddingProvider, string> = {
  openai: 'sk-...',
  nvidia: 'nvapi-...',
  openai_compatible: 'sk-...',
};

function presetToProvider(preset: ProviderPreset): AiProvider {
  return preset === 'nvidia' ? 'openai_compatible' : preset;
}

function comparableEmbBaseUrl(
  provider: EmbeddingProvider,
  baseUrl: string,
): string | null {
  if (provider === 'openai') return null;
  const trimmed = baseUrl.trim();
  if (trimmed) return normalizeOpenAiBaseUrl(trimmed);
  return provider === 'nvidia' ? NVIDIA_NIM_BASE_URL : null;
}

export function AiConfig() {
  const { accountId, accountRole, profileLoading } = useAuth();
  const canEdit = accountRole ? canEditSettings(accountRole) : false;
  const t = useTranslations('Settings.aiConfig');

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testingEmbeddings, setTestingEmbeddings] = useState(false);
  const [removing, setRemoving] = useState(false);

  const [configured, setConfigured] = useState(false);
  const [preset, setPreset] = useState<ProviderPreset>('openai');
  const [baseUrl, setBaseUrl] = useState('');
  const [model, setModel] = useState(AI_PROVIDER_DEFAULT_MODEL.openai);
  const [apiKey, setApiKey] = useState('');
  const [keyEdited, setKeyEdited] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [hasStoredKey, setHasStoredKey] = useState(false);

  // Independent embedding configuration state
  const [embeddingsProvider, setEmbeddingsProvider] =
    useState<EmbeddingProvider>('openai');
  const [embeddingsModel, setEmbeddingsModel] = useState(
    EMBEDDING_PROVIDER_DEFAULT_MODEL.openai,
  );
  const [embeddingsBaseUrl, setEmbeddingsBaseUrl] = useState('');
  const [embeddingsSendDimensions, setEmbeddingsSendDimensions] = useState(false);
  const [embeddingsKey, setEmbeddingsKey] = useState('');
  const [embeddingsKeyEdited, setEmbeddingsKeyEdited] = useState(false);
  const [showEmbeddingsKey, setShowEmbeddingsKey] = useState(false);
  const [hasStoredEmbeddingsKey, setHasStoredEmbeddingsKey] = useState(false);
  const [reuseChatKey, setReuseChatKey] = useState(false);

  // Current active index metadata from DB
  const [indexProvider, setIndexProvider] = useState<string | null>(null);
  const [indexModel, setIndexModel] = useState<string | null>(null);
  const [indexBaseUrl, setIndexBaseUrl] = useState<string | null>(null);
  const [kbRefreshToken, setKbRefreshToken] = useState(0);

  const [systemPrompt, setSystemPrompt] = useState('');
  const [isActive, setIsActive] = useState(false);
  const [autoReplyEnabled, setAutoReplyEnabled] = useState(false);
  const [maxPerConversation, setMaxPerConversation] = useState(3);
  const [handoffAgentId, setHandoffAgentId] = useState('');
  const [members, setMembers] = useState<AccountMember[]>([]);

  const loadedAccountIdRef = useRef<string | null>(null);

  const fetchConfig = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/ai/config');
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? t('loadFailed'));
        return;
      }
      if (data.configured) {
        setConfigured(true);
        const loadedProvider = data.provider as AiProvider;
        const loadedBaseUrl =
          typeof data.base_url === 'string' ? data.base_url : '';
        setBaseUrl(loadedBaseUrl);
        setPreset(
          loadedProvider === 'openai_compatible'
            ? isNvidiaBaseUrl(loadedBaseUrl)
              ? 'nvidia'
              : 'openai_compatible'
            : loadedProvider,
        );
        setModel(data.model);
        setSystemPrompt(data.system_prompt ?? '');
        setIsActive(data.is_active);
        setAutoReplyEnabled(data.auto_reply_enabled);
        setMaxPerConversation(data.auto_reply_max_per_conversation ?? 3);
        setHandoffAgentId(data.handoff_agent_id ?? '');
        setHasStoredKey(Boolean(data.has_key));
        setApiKey(data.has_key ? MASKED_KEY : '');
        setKeyEdited(false);

        const loadedEmbProvider = (data.embeddings_provider ??
          'openai') as EmbeddingProvider;
        setEmbeddingsProvider(loadedEmbProvider);
        setEmbeddingsModel(
          typeof data.embeddings_model === 'string' && data.embeddings_model
            ? data.embeddings_model
            : EMBEDDING_PROVIDER_DEFAULT_MODEL[loadedEmbProvider],
        );
        setEmbeddingsBaseUrl(
          typeof data.embeddings_base_url === 'string'
            ? data.embeddings_base_url
            : loadedEmbProvider === 'nvidia'
              ? NVIDIA_NIM_BASE_URL
              : '',
        );
        setHasStoredEmbeddingsKey(Boolean(data.has_embeddings_key));
        setEmbeddingsSendDimensions(Boolean(data.embeddings_send_dimensions));
        setEmbeddingsKey(data.has_embeddings_key ? MASKED_KEY : '');
        setEmbeddingsKeyEdited(false);
        setReuseChatKey(false);

        setIndexProvider(data.embeddings_index_provider ?? null);
        setIndexModel(data.embeddings_index_model ?? null);
        setIndexBaseUrl(data.embeddings_index_base_url ?? null);
      }
    } catch {
      toast.error(t('loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    if (!accountId || loadedAccountIdRef.current === accountId) return;
    loadedAccountIdRef.current = accountId;
    void fetchConfig();
    void fetchAccountMembers().then(setMembers);
  }, [accountId, fetchConfig]);

  const handlePresetChange = (next: ProviderPreset) => {
    setPreset(next);
    if (next === 'nvidia') {
      setBaseUrl(NVIDIA_NIM_BASE_URL);
    } else if (next === 'openai_compatible') {
      if (isNvidiaBaseUrl(baseUrl)) setBaseUrl('');
    } else {
      setBaseUrl('');
    }
    const isDefaultModel =
      Object.values(PRESET_DEFAULT_MODEL).includes(model) ||
      model.trim() === '';
    if (isDefaultModel) setModel(PRESET_DEFAULT_MODEL[next]);
  };

  const handleEmbeddingsProviderChange = (next: EmbeddingProvider) => {
    setEmbeddingsProvider(next);
    setReuseChatKey(false);
    if (next === 'nvidia') {
      setEmbeddingsBaseUrl(NVIDIA_NIM_BASE_URL);
    } else if (next === 'openai_compatible') {
      if (isNvidiaBaseUrl(embeddingsBaseUrl)) setEmbeddingsBaseUrl('');
    } else {
      setEmbeddingsBaseUrl('');
    }
    const isDefaultEmbModel =
      Object.values(EMBEDDING_PROVIDER_DEFAULT_MODEL).includes(
        embeddingsModel,
      ) || embeddingsModel.trim() === '';
    if (isDefaultEmbModel) {
      setEmbeddingsModel(EMBEDDING_PROVIDER_DEFAULT_MODEL[next]);
      setEmbeddingsSendDimensions(next === 'nvidia');
    }
  };

  const provider = presetToProvider(preset);
  const usesCustomBaseUrl = provider === 'openai_compatible';
  const embeddingsUsesBaseUrl =
    embeddingsProvider === 'nvidia' ||
    embeddingsProvider === 'openai_compatible';

  const chatReuseCompatible = canReuseChatCredentials({
    chatProvider: provider,
    chatBaseUrl: usesCustomBaseUrl ? baseUrl : null,
    embeddingsProvider,
    embeddingsBaseUrl: embeddingsUsesBaseUrl ? embeddingsBaseUrl : null,
  });

  useEffect(() => {
    if (!chatReuseCompatible && reuseChatKey) {
      setReuseChatKey(false);
    }
  }, [chatReuseCompatible, reuseChatKey]);

  const effectiveEmbBaseUrl = comparableEmbBaseUrl(
    embeddingsProvider,
    embeddingsBaseUrl,
  );
  const pendingIndexMismatch =
    Boolean(indexProvider && indexModel) &&
    (indexProvider !== embeddingsProvider ||
      indexModel !== embeddingsModel.trim() ||
      comparableEmbBaseUrl(
        indexProvider as EmbeddingProvider,
        indexBaseUrl ?? '',
      ) !== effectiveEmbBaseUrl);

  const keyPayload = () => (keyEdited ? apiKey.trim() : undefined);

  const embeddingsKeyPayload = () => {
    if (reuseChatKey) return undefined;
    return embeddingsKeyEdited ? embeddingsKey.trim() || null : undefined;
  };

  const buildBody = () => ({
    provider,
    base_url: usesCustomBaseUrl ? baseUrl.trim() : null,
    model: model.trim(),
    api_key: keyPayload(),
    embeddings_provider: embeddingsProvider,
    embeddings_model: embeddingsModel.trim(),
    embeddings_base_url: embeddingsUsesBaseUrl
      ? embeddingsBaseUrl.trim() || null
      : null,
    embeddings_dimensions: EMBEDDING_DIMENSIONS,
    embeddings_send_dimensions: embeddingsSendDimensions,
    embeddings_api_key: embeddingsKeyPayload(),
    reuse_chat_api_key: reuseChatKey,
    system_prompt: systemPrompt.trim() || null,
    is_active: isActive,
    auto_reply_enabled: autoReplyEnabled,
    auto_reply_max_per_conversation: maxPerConversation,
    handoff_agent_id: handoffAgentId || null,
  });

  const handleTest = async () => {
    if (usesCustomBaseUrl && !baseUrl.trim()) {
      toast.error(t('missingBaseUrl'));
      return;
    }
    setTesting(true);
    try {
      const res = await fetch('/api/ai/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider,
          base_url: usesCustomBaseUrl ? baseUrl.trim() : null,
          model: model.trim(),
          api_key: keyPayload(),
        }),
      });
      const data = await res.json();
      if (res.ok) toast.success(t('testSuccess'));
      else toast.error(data.error ?? t('testRejected'));
    } catch {
      toast.error(t('testNetworkError'));
    } finally {
      setTesting(false);
    }
  };

  const handleTestEmbeddings = async () => {
    if (embeddingsProvider === 'openai_compatible' && !embeddingsBaseUrl.trim()) {
      toast.error(t('missingBaseUrl'));
      return;
    }
    if (!embeddingsModel.trim()) {
      toast.error(t('missingEmbeddingsModel'));
      return;
    }
    setTestingEmbeddings(true);
    try {
      const candidateKey = reuseChatKey
        ? keyEdited
          ? apiKey.trim()
          : undefined
        : embeddingsKeyEdited
          ? embeddingsKey.trim()
          : undefined;
      const res = await fetch('/api/ai/embeddings/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: embeddingsProvider,
          model: embeddingsModel.trim(),
          base_url: embeddingsUsesBaseUrl
            ? embeddingsBaseUrl.trim() || null
            : null,
          dimensions: EMBEDDING_DIMENSIONS,
          send_dimensions: embeddingsSendDimensions,
          api_key: candidateKey,
          reuse_chat_api_key: reuseChatKey && !candidateKey,
        }),
      });
      const data = await res.json();
      if (res.ok) toast.success(t('testEmbeddingsSuccess'));
      else toast.error(data.error ?? t('testRejected'));
    } catch {
      toast.error(t('testNetworkError'));
    } finally {
      setTestingEmbeddings(false);
    }
  };

  const handleSave = async () => {
    if (usesCustomBaseUrl && !baseUrl.trim()) {
      toast.error(t('missingBaseUrl'));
      return;
    }
    if (!model.trim()) {
      toast.error(t('missingModel'));
      return;
    }
    if (!configured && !keyEdited) {
      toast.error(t('missingApiKey'));
      return;
    }
    if (embeddingsProvider === 'openai_compatible' && !embeddingsBaseUrl.trim()) {
      toast.error(t('missingEmbeddingsBaseUrl'));
      return;
    }
    if (!embeddingsModel.trim()) {
      toast.error(t('missingEmbeddingsModel'));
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
        if (data.reindex_required) {
          toast.warning(t('reindexRequiredAfterSave'));
        }
        await fetchConfig();
        setKbRefreshToken((n) => n + 1);
      } else {
        toast.error(data.error ?? t('saveFailed'));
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
        setPreset('openai');
        setBaseUrl('');
        setModel(AI_PROVIDER_DEFAULT_MODEL.openai);
        setHasStoredKey(false);
        setApiKey('');
        setKeyEdited(false);
        setEmbeddingsProvider('openai');
        setEmbeddingsModel(EMBEDDING_PROVIDER_DEFAULT_MODEL.openai);
        setEmbeddingsBaseUrl('');
        setEmbeddingsSendDimensions(false);
        setHasStoredEmbeddingsKey(false);
        setEmbeddingsKey('');
        setEmbeddingsKeyEdited(false);
        setReuseChatKey(false);
        setIsActive(false);
        setAutoReplyEnabled(false);
        setSystemPrompt('');
        setHandoffAgentId('');
        setKbRefreshToken((n) => n + 1);
      } else {
        const data = await res.json();
        toast.error(data.error ?? t('removeFailed'));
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

  const disabled = !canEdit || saving;
  const effectiveHasEmbeddingsKey = reuseChatKey
    ? hasStoredKey || (keyEdited && apiKey.trim().length > 0)
    : embeddingsKeyEdited
      ? embeddingsKey.trim().length > 0
      : hasStoredEmbeddingsKey;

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
            <CardDescription>{t('encryptionNotice')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label>{t('provider')}</Label>
                <Select
                  value={preset}
                  onValueChange={(v) => handlePresetChange(v as ProviderPreset)}
                  disabled={disabled}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="openai">{PRESET_LABEL.openai}</SelectItem>
                    <SelectItem value="anthropic">
                      {PRESET_LABEL.anthropic}
                    </SelectItem>
                    <SelectItem value="nvidia">{PRESET_LABEL.nvidia}</SelectItem>
                    <SelectItem value="openai_compatible">
                      {PRESET_LABEL.openai_compatible}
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
                  placeholder={PRESET_DEFAULT_MODEL[preset]}
                  disabled={disabled}
                />
              </div>
            </div>

            {usesCustomBaseUrl && (
              <div className="space-y-2">
                <Label htmlFor="ai-base-url">{t('baseUrl')}</Label>
                <Input
                  id="ai-base-url"
                  type="url"
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  placeholder={t('baseUrlPlaceholder')}
                  disabled={disabled}
                  autoComplete="off"
                />
                <p className="text-xs text-muted-foreground">
                  {t('baseUrlHint')}
                </p>
              </div>
            )}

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
                    placeholder={KEY_PLACEHOLDER[preset]}
                    disabled={disabled}
                    autoComplete="off"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((s) => !s)}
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
                  disabled={disabled || testing}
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
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center justify-between gap-2 text-base">
              <span className="flex items-center gap-2">
                <Database className="h-4 w-4 text-primary" />{' '}
                {t('embeddingsSectionTitle')}
              </span>
              <span className="rounded-md border border-border bg-muted/50 px-2 py-0.5 text-xs font-normal text-muted-foreground">
                {t('embeddingsFixedDimensions', {
                  dimensions: EMBEDDING_DIMENSIONS,
                })}
              </span>
            </CardTitle>
            <CardDescription>{t('embeddingsSectionDesc')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label>{t('embeddingsProvider')}</Label>
                <Select
                  value={embeddingsProvider}
                  onValueChange={(v) =>
                    handleEmbeddingsProviderChange(v as EmbeddingProvider)
                  }
                  disabled={disabled}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="openai">
                      {EMBEDDING_PRESET_LABEL.openai}
                    </SelectItem>
                    <SelectItem value="nvidia">
                      {EMBEDDING_PRESET_LABEL.nvidia}
                    </SelectItem>
                    <SelectItem value="openai_compatible">
                      {EMBEDDING_PRESET_LABEL.openai_compatible}
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label htmlFor="ai-embeddings-model">
                  {t('embeddingsModel')}
                </Label>
                <Input
                  id="ai-embeddings-model"
                  value={embeddingsModel}
                  onChange={(e) => setEmbeddingsModel(e.target.value)}
                  placeholder={EMBEDDING_PROVIDER_DEFAULT_MODEL[embeddingsProvider]}
                  disabled={disabled}
                />
              </div>
            </div>

            {embeddingsUsesBaseUrl && (
              <div className="space-y-2">
                <Label htmlFor="ai-embeddings-base-url">
                  {t('embeddingsBaseUrl')}
                </Label>
                <Input
                  id="ai-embeddings-base-url"
                  type="url"
                  value={embeddingsBaseUrl}
                  onChange={(e) => setEmbeddingsBaseUrl(e.target.value)}
                  placeholder={t('baseUrlPlaceholder')}
                  disabled={disabled}
                  autoComplete="off"
                />
                <p className="text-xs text-muted-foreground">
                  {t('embeddingsBaseUrlHint')}
                </p>
              </div>
            )}

            <div className="flex items-center justify-between gap-4 rounded-md border border-border p-3">
              <div>
                <p className="text-sm font-medium text-foreground">
                  {t('embeddingsSendDimensions', {
                    dimensions: EMBEDDING_DIMENSIONS,
                  })}
                </p>
                <p className="text-xs text-muted-foreground">
                  {t('embeddingsSendDimensionsDesc', {
                    dimensions: EMBEDDING_DIMENSIONS,
                  })}
                </p>
              </div>
              <Switch
                checked={embeddingsSendDimensions}
                onCheckedChange={setEmbeddingsSendDimensions}
                disabled={disabled}
              />
            </div>

            {chatReuseCompatible && (
              <div className="flex items-center justify-between gap-4 rounded-md border border-border p-3">
                <div>
                  <p className="text-sm font-medium text-foreground">
                    {t('reuseChatKey')}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {t('reuseChatKeyDesc')}
                  </p>
                </div>
                <Switch
                  checked={reuseChatKey}
                  onCheckedChange={setReuseChatKey}
                  disabled={disabled}
                />
              </div>
            )}

            {!reuseChatKey && (
              <div className="space-y-2">
                <Label htmlFor="ai-embeddings-key">
                  {t('embeddingsKey')}{' '}
                  <span className="font-normal text-muted-foreground">
                    {t('optionalSemanticSearch')}
                  </span>
                </Label>
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <Input
                      id="ai-embeddings-key"
                      type={showEmbeddingsKey ? 'text' : 'password'}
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
                      placeholder={EMBEDDING_KEY_PLACEHOLDER[embeddingsProvider]}
                      disabled={disabled}
                      autoComplete="off"
                    />
                    <button
                      type="button"
                      onClick={() => setShowEmbeddingsKey((s) => !s)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                      tabIndex={-1}
                    >
                      {showEmbeddingsKey ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                  <Button
                    variant="outline"
                    onClick={handleTestEmbeddings}
                    disabled={disabled || testingEmbeddings}
                  >
                    {testingEmbeddings ? (
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    ) : (
                      <CheckCircle2 className="mr-2 h-4 w-4" />
                    )}
                    {t('testEmbeddings')}
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">
                  {t('embeddingsKeyHint')}
                </p>
              </div>
            )}

            {reuseChatKey && (
              <div className="flex justify-end">
                <Button
                  variant="outline"
                  onClick={handleTestEmbeddings}
                  disabled={disabled || testingEmbeddings}
                >
                  {testingEmbeddings ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="mr-2 h-4 w-4" />
                  )}
                  {t('testEmbeddings')}
                </Button>
              </div>
            )}

            {pendingIndexMismatch && (
              <div className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  {t('embeddingsMismatchNotice', {
                    indexProvider: indexProvider ?? '',
                    indexModel: indexModel ?? '',
                  })}
                </span>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t('behaviour')}</CardTitle>
            <CardDescription>{t('behaviourDesc')}</CardDescription>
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
                max={20}
                value={maxPerConversation}
                onChange={(e) =>
                  setMaxPerConversation(
                    Math.min(20, Math.max(1, Number(e.target.value) || 1)),
                  )
                }
                disabled={disabled || !autoReplyEnabled}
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

        <AiKnowledgeCard
          accountId={accountId}
          canEdit={canEdit}
          hasEmbeddingsKey={effectiveHasEmbeddingsKey}
          refreshToken={kbRefreshToken}
        />

        <div className="flex items-center justify-between">
          {configured ? (
            <Button
              variant="ghost"
              onClick={handleRemove}
              disabled={!canEdit || removing}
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
