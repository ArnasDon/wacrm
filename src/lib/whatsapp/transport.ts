/**
 * Provider-neutral outbound WhatsApp transport.
 *
 * Every shared send path — the inbox composer, API v1, reactions,
 * broadcasts, automations, flows and AI auto-reply — goes through a
 * `WhatsAppTransport` resolved from the account's
 * `whatsapp_config.provider` (migration 075). `cloud_api` is the default
 * and wraps the existing Meta Cloud API helpers (`transport-meta.ts`);
 * the WhatsApp Web (Baileys) adapter will implement the same contract in
 * a later phase. Keeping the factory and interface here means callers
 * never branch on provider themselves.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import type { MessageTemplate } from '@/types'
import { decrypt } from './encryption'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { createMetaTransport } from './transport-meta'
import type { MetaTransportCredentials } from './transport-meta'
import type { ProviderMessageKey, WhatsAppProvider } from './events'
import type { InteractiveButton, InteractiveListSection } from './interactive'
import type { SendTimeParams } from './template-send-builder'

export type { ProviderMessageKey, WhatsAppProvider } from './events'
export type { MetaTransportCredentials } from './transport-meta'

export type TransportMediaKind = 'image' | 'video' | 'document' | 'audio'

export interface ProviderSendResult {
  /** Provider-assigned message id: Meta's wamid or the Baileys key id. */
  providerMessageId: string
  /** Baileys message key; absent for Cloud API. */
  key?: ProviderMessageKey
  /** Provider timestamp, when it supplies one. */
  timestamp?: number
}

export interface SendTextInput {
  to: string
  text: string
  /** Provider id of the message being replied to. */
  contextMessageId?: string
}

export interface SendMediaInput {
  to: string
  accountId: string
  kind: TransportMediaKind
  link: string
  caption?: string
  filename?: string
  contextMessageId?: string
}

export interface SendTemplateInput {
  to: string
  accountId: string
  templateName: string
  language?: string
  template?: MessageTemplate
  messageParams?: SendTimeParams
  params?: string[]
  contextMessageId?: string
}

export interface SendInteractiveButtonsInput {
  to: string
  bodyText: string
  headerText?: string
  footerText?: string
  buttons: InteractiveButton[]
  contextMessageId?: string
}

export interface SendInteractiveListInput {
  to: string
  bodyText: string
  buttonLabel: string
  headerText?: string
  footerText?: string
  sections: InteractiveListSection[]
  contextMessageId?: string
}

export interface SendReactionInput {
  to: string
  /** Provider id of the message being reacted to. */
  targetMessageId: string
  /** Single emoji, or '' to remove the reaction. */
  emoji: string
}

export interface SendTypingInput {
  /** Provider id of the inbound message we're about to answer. */
  messageId: string
}

export interface WhatsAppTransport {
  readonly provider: WhatsAppProvider
  sendText(input: SendTextInput): Promise<ProviderSendResult>
  sendMedia(input: SendMediaInput): Promise<ProviderSendResult>
  sendTemplate(input: SendTemplateInput): Promise<ProviderSendResult>
  sendInteractiveButtons(input: SendInteractiveButtonsInput): Promise<ProviderSendResult>
  sendInteractiveList(input: SendInteractiveListInput): Promise<ProviderSendResult>
  sendReaction(input: SendReactionInput): Promise<ProviderSendResult>
  sendTyping(input: SendTypingInput): Promise<void>
}

/** Thrown when an account has no usable provider configuration. */
export class WhatsAppNotConfiguredError extends Error {
  constructor(
    message = 'WhatsApp not configured. Please set up your WhatsApp integration first.'
  ) {
    super(message)
    this.name = 'WhatsAppNotConfiguredError'
  }
}

/**
 * Thrown when an account is configured for a provider whose transport is
 * not implemented in this build yet (Baileys before its adapter lands).
 */
export class TransportUnavailableError extends Error {
  readonly provider: WhatsAppProvider
  constructor(provider: WhatsAppProvider) {
    super(`WhatsApp transport "${provider}" is not available in this build yet`)
    this.name = 'TransportUnavailableError'
    this.provider = provider
  }
}

/** The subset of a `whatsapp_config` row the transport needs. */
export interface WhatsAppConfigLike {
  provider?: string | null
  phone_number_id?: string | null
  access_token?: string | null
}

export interface GetTransportOptions {
  /** The account's `whatsapp_config` row, if the caller already loaded
   *  it (avoids a second query). */
  config?: WhatsAppConfigLike | null
  /** Already-decrypted credentials, for callers that decrypt the access
   *  token themselves. */
  credentials?: (MetaTransportCredentials & { provider?: string | null }) | null
  /** Service-role client used to load the config when neither `config`
   *  nor `credentials` is supplied. */
  db?: SupabaseClient
}

/** Unknown or missing provider values keep the legacy Cloud API default. */
export function normalizeProvider(value: unknown): WhatsAppProvider {
  return value === 'baileys' ? 'baileys' : 'cloud_api'
}

async function loadWhatsAppConfig(
  accountId: string,
  db?: SupabaseClient
): Promise<WhatsAppConfigLike> {
  const client = db ?? supabaseAdmin()
  const { data, error } = await client
    .from('whatsapp_config')
    .select('*')
    .eq('account_id', accountId)
    .single()
  if (error || !data) {
    throw new WhatsAppNotConfiguredError()
  }
  return data as WhatsAppConfigLike
}

function resolveMetaCredentials(
  config: WhatsAppConfigLike | null
): MetaTransportCredentials {
  if (!config?.phone_number_id || !config.access_token) {
    throw new WhatsAppNotConfiguredError()
  }
  return {
    phoneNumberId: config.phone_number_id,
    accessToken: decrypt(config.access_token),
  }
}

/**
 * Resolve the account's outbound transport.
 *
 * Provider comes from `whatsapp_config.provider` (default `cloud_api`).
 * Callers that already hold the config row or decrypted credentials can
 * pass them in; otherwise the row is loaded from `whatsapp_config`.
 */
export async function getTransport(
  accountId: string,
  options: GetTransportOptions = {}
): Promise<WhatsAppTransport> {
  const config =
    options.config ??
    (options.credentials ? null : await loadWhatsAppConfig(accountId, options.db))
  const provider = normalizeProvider(
    options.config?.provider ?? options.credentials?.provider ?? config?.provider
  )

  if (provider === 'baileys') {
    throw new TransportUnavailableError(provider)
  }

  const credentials = options.credentials ?? resolveMetaCredentials(config)
  return createMetaTransport({
    phoneNumberId: credentials.phoneNumberId,
    accessToken: credentials.accessToken,
  })
}
