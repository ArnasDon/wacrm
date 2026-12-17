import type { MessageTemplateStatus } from '@/types'

const ALLOWED: ReadonlyArray<MessageTemplateStatus> = [
  'DRAFT',
  'PENDING',
  'APPROVED',
  'REJECTED',
  'PAUSED',
  'DISABLED',
  'IN_APPEAL',
  'PENDING_DELETION',
]

/** What Meta calls by another name, or announces as an event of the webhook. */
const ALIASES: Record<string, MessageTemplateStatus> = {
  PENDING_REVIEW: 'PENDING',
  REINSTATED: 'APPROVED',
  UNPAUSED: 'APPROVED',
  DELETED: 'DISABLED',
}

/**
 * Status a webhook event leaves the template in, or null when the event says
 * nothing about it (`FLAGGED` warns about its quality, but it still sends).
 */
export function statusFromEvent(raw: string): MessageTemplateStatus | null {
  const upper = (raw ?? '').toUpperCase()
  if (Object.hasOwn(ALIASES, upper)) return ALIASES[upper]
  return ALLOWED.find((status) => status === upper) ?? null
}

/**
 * Status of a template as the sync poll or the submit response give it.
 * Anything we don't recognise falls back to `PENDING`, so the row is still
 * visible to the user instead of silently dropped.
 */
export function normalizeStatus(raw: string): MessageTemplateStatus {
  return statusFromEvent(raw) ?? 'PENDING'
}
