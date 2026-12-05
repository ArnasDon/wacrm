import type { SupabaseClient } from '@supabase/supabase-js'
import { decrypt } from '@/lib/whatsapp/encryption'
import {
  EMBEDDING_DIMENSIONS,
  isEmbeddingProvider,
  type AiConfig,
  type AiProvider,
  type EmbeddingConfig,
  type EmbeddingIndexState,
  type EmbeddingProvider,
} from './types'
import { EMBEDDING_MODEL } from './embeddings'
import { NVIDIA_NIM_BASE_URL, normalizeOpenAiBaseUrl } from './base-url'

interface AiConfigRow {
  provider: AiProvider
  base_url: string | null
  model: string
  api_key: string
  system_prompt: string | null
  is_active: boolean
  auto_reply_enabled: boolean
  auto_reply_max_per_conversation: number
  handoff_agent_id: string | null
  embeddings_api_key: string | null
  embeddings_provider?: string | null
  embeddings_model?: string | null
  embeddings_base_url?: string | null
  embeddings_dimensions?: number | null
  embeddings_send_dimensions?: boolean | null
  embeddings_index_provider?: string | null
  embeddings_index_model?: string | null
  embeddings_index_base_url?: string | null
  embeddings_indexed_at?: string | null
}

const CONFIG_COLUMNS =
  'provider, base_url, model, api_key, system_prompt, is_active, auto_reply_enabled, auto_reply_max_per_conversation, handoff_agent_id, embeddings_api_key, embeddings_provider, embeddings_model, embeddings_base_url, embeddings_dimensions, embeddings_send_dimensions, embeddings_index_provider, embeddings_index_model, embeddings_index_base_url, embeddings_indexed_at'

const LEGACY_CONFIG_COLUMNS =
  'provider, base_url, model, api_key, system_prompt, is_active, auto_reply_enabled, auto_reply_max_per_conversation, handoff_agent_id, embeddings_api_key'

const EMBEDDINGS_COLUMNS =
  'embeddings_api_key, embeddings_provider, embeddings_model, embeddings_base_url, embeddings_dimensions, embeddings_send_dimensions, embeddings_index_provider, embeddings_index_model, embeddings_index_base_url, embeddings_indexed_at'

export function isMissingSchemaError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const code = (err as { code?: string }).code
  return code === '42703' || code === '42P01' || code === 'PGRST205' || code === 'PGRST202'
}

function resolveEmbeddingsProvider(raw: unknown): EmbeddingProvider {
  return isEmbeddingProvider(raw) ? raw : 'openai'
}

function resolveEmbeddingsBaseUrl(
  provider: EmbeddingProvider,
  raw: string | null | undefined,
): string | null {
  if (provider === 'openai') return null
  const trimmed = typeof raw === 'string' ? raw.trim() : ''
  if (trimmed) return normalizeOpenAiBaseUrl(trimmed)
  return provider === 'nvidia' ? NVIDIA_NIM_BASE_URL : null
}

function mapEmbeddingIndex(row: Partial<AiConfigRow>): EmbeddingIndexState {
  return {
    provider: isEmbeddingProvider(row.embeddings_index_provider)
      ? row.embeddings_index_provider
      : null,
    model:
      typeof row.embeddings_index_model === 'string' &&
      row.embeddings_index_model.trim()
        ? row.embeddings_index_model.trim()
        : null,
    baseUrl:
      typeof row.embeddings_index_base_url === 'string' &&
      row.embeddings_index_base_url.trim()
        ? normalizeOpenAiBaseUrl(row.embeddings_index_base_url)
        : null,
    indexedAt: row.embeddings_indexed_at ?? null,
  }
}

export function buildEmbeddingConfigFromAiConfig(
  config: Pick<
    AiConfig,
    | 'embeddingsApiKey'
    | 'embeddingsProvider'
    | 'embeddingsModel'
    | 'embeddingsBaseUrl'
    | 'embeddingsDimensions'
    | 'embeddingsSendDimensions'
  >,
): EmbeddingConfig | null {
  if (!config.embeddingsApiKey) return null
  return {
    provider: config.embeddingsProvider,
    model: config.embeddingsModel,
    baseUrl: config.embeddingsBaseUrl,
    apiKey: config.embeddingsApiKey,
    dimensions: config.embeddingsDimensions,
    sendDimensions: config.embeddingsSendDimensions,
  }
}

/**
 * Load and decrypt the account's AI config for *use* (draft or
 * auto-reply). Returns `null` when there's no row or the master switch
 * (`is_active`) is off — both mean "AI is not available", which callers
 * treat identically. Throws only if the stored chat key can't be
 * decrypted (mismatched `ENCRYPTION_KEY`), so that distinct failure
 * surfaces rather than looking like "not configured".
 */
export async function loadAiConfig(
  db: SupabaseClient,
  accountId: string,
  opts: { requireActive?: boolean } = {},
): Promise<AiConfig | null> {
  const { requireActive = true } = opts
  let { data, error } = await db
    .from('ai_configs')
    .select(CONFIG_COLUMNS)
    .eq('account_id', accountId)
    .maybeSingle()

  if (error && isMissingSchemaError(error)) {
    const legacy = await db
      .from('ai_configs')
      .select(LEGACY_CONFIG_COLUMNS)
      .eq('account_id', accountId)
      .maybeSingle()
    data = legacy.data as typeof data
    error = legacy.error
  }

  if (error) throw error
  if (!data) return null

  const row = data as AiConfigRow
  if (requireActive && !row.is_active) return null
  if (!row.api_key) return null

  let embeddingsApiKey: string | null = null
  if (row.embeddings_api_key) {
    try {
      embeddingsApiKey = decrypt(row.embeddings_api_key)
    } catch {
      console.error(
        `[ai config] embeddings key for account ${accountId} could not be decrypted — check ENCRYPTION_KEY; semantic search is disabled until it is re-entered.`,
      )
      embeddingsApiKey = null
    }
  }

  const embeddingsProvider = resolveEmbeddingsProvider(row.embeddings_provider)
  const embeddingsModel =
    typeof row.embeddings_model === 'string' && row.embeddings_model.trim()
      ? row.embeddings_model.trim()
      : EMBEDDING_MODEL
  const embeddingsBaseUrl = resolveEmbeddingsBaseUrl(
    embeddingsProvider,
    row.embeddings_base_url,
  )

  return {
    provider: row.provider,
    baseUrl: row.base_url ?? null,
    model: row.model,
    apiKey: decrypt(row.api_key),
    systemPrompt: row.system_prompt,
    isActive: row.is_active,
    autoReplyEnabled: row.auto_reply_enabled,
    autoReplyMaxPerConversation: row.auto_reply_max_per_conversation,
    handoffAgentId: row.handoff_agent_id,
    embeddingsApiKey,
    embeddingsProvider,
    embeddingsModel,
    embeddingsBaseUrl,
    embeddingsDimensions: EMBEDDING_DIMENSIONS,
    embeddingsSendDimensions: Boolean(row.embeddings_send_dimensions),
    embeddingsIndex: mapEmbeddingIndex(row),
  }
}

export interface LoadedEmbeddingsConfig {
  config: EmbeddingConfig | null
  index: EmbeddingIndexState
  corrupt: boolean
}

/**
 * Load + decrypt just the embeddings configuration, independent of
 * `is_active`. Used by the knowledge-base ingest and reindex routes.
 */
export async function loadEmbeddingsConfig(
  db: SupabaseClient,
  accountId: string,
): Promise<LoadedEmbeddingsConfig> {
  let { data, error } = await db
    .from('ai_configs')
    .select(EMBEDDINGS_COLUMNS)
    .eq('account_id', accountId)
    .maybeSingle()

  if (error && isMissingSchemaError(error)) {
    const legacy = await db
      .from('ai_configs')
      .select('embeddings_api_key')
      .eq('account_id', accountId)
      .maybeSingle()
    data = legacy.data as typeof data
    error = legacy.error
  }

  const emptyIndex: EmbeddingIndexState = {
    provider: null,
    model: null,
    baseUrl: null,
    indexedAt: null,
  }

  if (error || !data) {
    return { config: null, index: emptyIndex, corrupt: false }
  }

  const row = data as Partial<AiConfigRow>
  const index = mapEmbeddingIndex(row)

  if (!row.embeddings_api_key) {
    return { config: null, index, corrupt: false }
  }

  let apiKey: string
  try {
    apiKey = decrypt(row.embeddings_api_key)
  } catch {
    console.error(
      `[ai config] embeddings key for account ${accountId} could not be decrypted — check ENCRYPTION_KEY.`,
    )
    return { config: null, index, corrupt: true }
  }

  const provider = resolveEmbeddingsProvider(row.embeddings_provider)
  const model =
    typeof row.embeddings_model === 'string' && row.embeddings_model.trim()
      ? row.embeddings_model.trim()
      : EMBEDDING_MODEL
  const baseUrl = resolveEmbeddingsBaseUrl(provider, row.embeddings_base_url)

  return {
    config: {
      provider,
      model,
      baseUrl,
      apiKey,
      dimensions: EMBEDDING_DIMENSIONS,
      sendDimensions: Boolean(row.embeddings_send_dimensions),
    },
    index,
    corrupt: false,
  }
}

/**
 * Backwards-compatible wrapper returning `{ key, corrupt }`.
 */
export async function loadEmbeddingsKey(
  db: SupabaseClient,
  accountId: string,
): Promise<{ key: string | null; corrupt: boolean }> {
  const { config, corrupt } = await loadEmbeddingsConfig(db, accountId)
  return { key: config?.apiKey ?? null, corrupt }
}
