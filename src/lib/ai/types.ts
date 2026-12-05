// ============================================================
// Shared types for the AI reply assistant (bring-your-own-key).
//
// One small provider-agnostic surface so the inbox draft route and the
// inbound auto-reply bot both talk to `generateReply` without caring
// whether the account is on OpenAI, Anthropic, or any OpenAI-compatible
// provider (e.g. NVIDIA NIM).
// ============================================================

export const AI_PROVIDERS = ['openai', 'anthropic', 'openai_compatible'] as const
export type AiProvider = (typeof AI_PROVIDERS)[number]

export function isAiProvider(value: unknown): value is AiProvider {
  return typeof value === 'string' && (AI_PROVIDERS as readonly string[]).includes(value)
}

export const EMBEDDING_PROVIDERS = ['openai', 'nvidia', 'openai_compatible'] as const
export type EmbeddingProvider = (typeof EMBEDDING_PROVIDERS)[number]
export type EmbeddingInputType = 'passage' | 'query'

export const EMBEDDING_DIMENSIONS = 1536 as const

export function isEmbeddingProvider(value: unknown): value is EmbeddingProvider {
  return (
    typeof value === 'string' &&
    (EMBEDDING_PROVIDERS as readonly string[]).includes(value)
  )
}

export interface EmbeddingConfig {
  provider: EmbeddingProvider
  model: string
  baseUrl: string | null
  apiKey: string
  dimensions: typeof EMBEDDING_DIMENSIONS
  /** When true, include `dimensions: 1536` in the provider request body
   *  (for Matryoshka / tunable models whose default size differs). */
  sendDimensions?: boolean
}

export interface EmbeddingIndexState {
  provider: EmbeddingProvider | null
  model: string | null
  baseUrl: string | null
  indexedAt: string | null
}

/**
 * Account AI setup, decrypted and ready to use. Produced by
 * `loadAiConfig` — `apiKey` is the plaintext BYO provider key
 * (stored AES-256-GCM-encrypted at rest).
 */
export interface AiConfig {
  provider: AiProvider
  /** Base URL for `openai_compatible` providers (e.g. NVIDIA NIM). Null
   *  for built-in `openai` / `anthropic` endpoints. */
  baseUrl: string | null
  model: string
  apiKey: string
  systemPrompt: string | null
  isActive: boolean
  autoReplyEnabled: boolean
  autoReplyMaxPerConversation: number
  /** Where auto-reply hands a conversation off when the model bails: an
   *  agent's `auth.users.id`, or null to leave it unassigned (drop into
   *  the shared queue). */
  handoffAgentId: string | null
  /** Optional provider-agnostic key for embeddings. When set, the
   *  knowledge base is embedded and semantic retrieval turns on; when
   *  null, retrieval falls back to lexical full-text search. */
  embeddingsApiKey: string | null
  embeddingsProvider: EmbeddingProvider
  embeddingsModel: string
  embeddingsBaseUrl: string | null
  embeddingsDimensions: typeof EMBEDDING_DIMENSIONS
  embeddingsSendDimensions: boolean
  embeddingsIndex: EmbeddingIndexState
}

/** A single conversation turn in the shape both providers accept. */
export interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
}

/**
 * Token counts for one provider call, normalized across OpenAI
 * (`prompt`/`completion`) and Anthropic (`input`/`output`). Null when
 * the provider didn't return usage. Logged to `ai_usage_log`.
 */
export interface AiUsage {
  promptTokens: number
  completionTokens: number
  totalTokens: number
}

/** Raw text + usage a provider adapter returns before handoff parsing. */
export interface ProviderResult {
  text: string
  usage: AiUsage | null
}

/** Outcome of a generation call. */
export interface GenerateResult {
  /** The reply text, with any handoff sentinel stripped. */
  text: string
  /** True when the model asked to hand off to a human (auto-reply mode). */
  handoff: boolean
  /** Provider token usage for this call, or null when unavailable. */
  usage: AiUsage | null
}

/**
 * Typed error for every AI failure mode. `status` maps cleanly to an
 * HTTP response in the draft route; `code` lets the UI/tests branch
 * (invalid_key vs rate_limited vs timeout, etc.).
 */
export class AiError extends Error {
  readonly code: string
  readonly status: number
  constructor(message: string, opts: { code?: string; status?: number } = {}) {
    super(message)
    this.name = 'AiError'
    this.code = opts.code ?? 'ai_error'
    this.status = opts.status ?? 502
  }
}
