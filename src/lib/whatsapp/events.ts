/**
 * Provider-neutral inbound WhatsApp events.
 *
 * The Meta Cloud API webhook and the WhatsApp Web (Baileys) event
 * normalizer both translate their provider-specific payloads into these
 * shapes, so `inbound-pipeline.ts` owns contact/conversation resolution,
 * message persistence, flows, automations, AI replies and public
 * webhooks exactly once.
 */

import type { WaIdentity } from './wa-identity'

export type WhatsAppProvider = 'cloud_api' | 'baileys'

/** Baileys message key — the address of a message for later replies,
 *  reactions, edits and revokes. Absent for Cloud API messages. */
export interface ProviderMessageKey {
  remoteJid: string
  id: string
  fromMe: boolean
  participant?: string
}

/** The `content_type` values the `messages` table accepts (migration 010
 *  added `interactive`). */
export type NormalizedContentType =
  | 'text'
  | 'image'
  | 'document'
  | 'audio'
  | 'video'
  | 'location'
  | 'template'
  | 'interactive'

export interface NormalizedInboundMessageEvent {
  kind: 'message'
  provider: WhatsAppProvider
  /** Tenant. Drives every contact / conversation lookup and the engines'
   *  active-row dispatch. */
  accountId: string
  /** Sender-of-record for inserts that need a NOT NULL user_id FK
   *  (contacts, conversations) — the admin who saved the config. */
  configOwnerUserId: string
  /** Provider-assigned message id: Meta's wamid or the Baileys key id. */
  providerMessageId: string
  /** Baileys message key; absent for Cloud API. */
  providerMessageKey?: ProviderMessageKey
  /** Unix seconds, as the provider reported it. */
  timestamp: number
  /** Provider's raw content type (Meta's `message.type`: `text`,
   *  `image`, `button`, `unsupported`, …). Only used for the
   *  `[<type>]` conversation-preview fallback. */
  rawType: string
  /** The `content_type` stored on the messages row. */
  contentType: NormalizedContentType
  identity: WaIdentity
  contentText: string | null
  mediaUrl: string | null
  mediaType: string | null
  /** Stable id of the tapped button / list row, when this is an
   *  interactive reply. */
  interactiveReplyId: string | null
  /** Provider account of a message it could not hand over (Meta's
   *  `type: 'unsupported'` delivery). */
  errorCode: number | null
  errorTitle: string | null
  errorDetails: string | null
  /** Provider id of the quoted message, when this is a swipe-reply. */
  replyToProviderMessageId?: string | null
  /** Click-to-WhatsApp referral payload (Meta); captured first-touch. */
  referral?: unknown
  raw?: unknown
}

export interface NormalizedInboundReactionEvent {
  kind: 'reaction'
  provider: WhatsAppProvider
  accountId: string
  configOwnerUserId: string
  providerMessageId: string
  providerMessageKey?: ProviderMessageKey
  timestamp: number
  identity: WaIdentity
  /** Provider id of the message being reacted to. */
  targetProviderMessageId: string
  /** Single emoji, or '' to remove the reaction. */
  emoji: string
  referral?: unknown
  raw?: unknown
}

export interface NormalizedStatusFailure {
  code: number
  title: string
  details: string | null
}

export interface NormalizedStatusEvent {
  kind: 'status'
  provider: WhatsAppProvider
  /** Null when the status names a number that belongs to no account. */
  accountId: string | null
  providerMessageId: string
  status: string
  /** Unix seconds as the provider sent it (Meta sends a string). */
  timestamp: string | number
  failure: NormalizedStatusFailure | null
  raw?: unknown
}

export type NormalizedInboundEvent =
  | NormalizedInboundMessageEvent
  | NormalizedInboundReactionEvent
  | NormalizedStatusEvent
