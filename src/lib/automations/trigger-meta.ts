import { formatDistanceToNow } from 'date-fns'

import { dateFnsLocale } from '@/lib/i18n/date-locale'
import type { AutomationTriggerType } from '@/types'

/** The triggers something in the app fires. The builder offers only these. */
export const SUPPORTED_TRIGGERS: readonly AutomationTriggerType[] = [
  'new_message_received',
  'first_inbound_message',
  'keyword_match',
  'interactive_reply',
  'new_contact_created',
  'tag_added',
]

export function isSupportedTrigger(type: string): boolean {
  return (SUPPORTED_TRIGGERS as readonly string[]).includes(type)
}

export interface TriggerMeta {
  /** Name of the trigger in `Automations.builder.triggers`, or null when the
   *  type is one this version does not know. */
  labelKey: AutomationTriggerType | null
  /** Tailwind classes for the Badge pill on the list row. */
  pillClass: string
}

const TRIGGER_META: Record<AutomationTriggerType, TriggerMeta> = {
  new_message_received: {
    labelKey: 'new_message_received',
    pillClass: 'border-info/30 bg-info/10 text-info',
  },
  first_inbound_message: {
    labelKey: 'first_inbound_message',
    pillClass: 'border-teal-500/30 bg-teal-500/10 text-teal-700 dark:text-teal-300',
  },
  keyword_match: {
    labelKey: 'keyword_match',
    pillClass: 'border-purple-500/30 bg-purple-500/10 text-purple-700 dark:text-purple-300',
  },
  new_contact_created: {
    labelKey: 'new_contact_created',
    pillClass: 'border-primary/30 bg-primary/10 text-primary',
  },
  conversation_assigned: {
    labelKey: 'conversation_assigned',
    pillClass: 'border-cyan-500/30 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300',
  },
  tag_added: {
    labelKey: 'tag_added',
    pillClass: 'border-warning/30 bg-warning/10 text-warning',
  },
  time_based: {
    labelKey: 'time_based',
    pillClass: 'border-border bg-muted-foreground/10 text-muted-foreground',
  },
  interactive_reply: {
    labelKey: 'interactive_reply',
    pillClass: 'border-pink-500/30 bg-pink-500/10 text-pink-700 dark:text-pink-300',
  },
}

export function triggerMeta(t: AutomationTriggerType | string): TriggerMeta {
  return (
    TRIGGER_META[t as AutomationTriggerType] ?? {
      labelKey: null,
      pillClass: 'border-border bg-muted-foreground/10 text-muted-foreground',
    }
  )
}

/** «hace 2 horas» in the app's language; null when there is no date. */
export function formatRelative(iso: string | null | undefined, locale: string): string | null {
  if (!iso) return null
  const then = new Date(iso)
  if (Number.isNaN(then.getTime())) return null
  return formatDistanceToNow(then, { addSuffix: true, locale: dateFnsLocale(locale) })
}
