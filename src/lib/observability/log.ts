import { AsyncLocalStorage } from 'node:async_hooks'
import { describeError, redactText, wamidRef } from './redact'

// ============================================================
// Server log: one JSON object per line, always with the same names, so a
// message can be followed from reception to delivery (contract C-3).
//
//   log.event('message.received', { accountId, conversationId, wamid })
//   log.warn('message.duplicate', { wamid, code: 'already_stored' })
//   log.error('message.failed', { wamid, error })
//
// Event names are `subject.outcome` and constant: anything variable is a
// field. Fields hold ids, codes and counts — never message text or numbers.
// Strings are masked anyway, and `wamid` is written as `wamid_ref`.
//
// `withLogContext` attaches fields to every line written inside it, so an
// engine called by the webhook does not need to receive the `wamid`.
// ============================================================

type LogValue = string | number | boolean | null | undefined

export interface LogFields {
  accountId?: string | null
  conversationId?: string | null
  /** WhatsApp message id. Written as a reference, never as received. */
  wamid?: string | null
  /** The person being served. `withRoute` sets it. */
  userId?: string | null
  /** Short machine-readable reason. */
  code?: string | number | null
  /** Reduced to name, code, masked message and first stack frame. */
  error?: unknown
  [field: string]: LogValue | unknown
}

type Level = 'info' | 'warn' | 'error'

// On `globalThis`: Next bundles the routes and instrumentation.ts separately,
// and each copy of this module would otherwise have its own context.
const store = globalThis as typeof globalThis & { __logContext?: AsyncLocalStorage<LogFields> }
const context = (store.__logContext ??= new AsyncLocalStorage<LogFields>())

const NAMES: Record<string, string> = {
  accountId: 'account_id',
  conversationId: 'conversation_id',
  requestId: 'request_id',
  userId: 'user_id',
  contactId: 'contact_id',
  messageId: 'message_id',
}

function write(level: Level, event: string, fields: LogFields) {
  const line: Record<string, unknown> = { time: new Date().toISOString(), level, event }
  for (const [name, value] of Object.entries({ ...context.getStore(), ...fields })) {
    if (value == null) continue
    if (name === 'wamid') line.wamid_ref = wamidRef(String(value))
    else if (name === 'error') line.error = describeError(value)
    else if (typeof value === 'number' || typeof value === 'boolean') line[NAMES[name] ?? name] = value
    else if (typeof value === 'string') line[NAMES[name] ?? name] = redactText(value)
    // An object could carry a whole row: only its presence is noted.
    else line[NAMES[name] ?? name] = '[omitted]'
  }
  const text = JSON.stringify(line)
  if (level === 'error') console.error(text)
  else if (level === 'warn') console.warn(text)
  else console.log(text)
}

export const log = {
  event: (name: string, fields: LogFields = {}) => write('info', name, fields),
  warn: (name: string, fields: LogFields = {}) => write('warn', name, fields),
  error: (name: string, fields: LogFields = {}) => write('error', name, fields),
}

/** Adds `fields` to every line logged by `fn` and by whatever it awaits. */
export function withLogContext<T>(fields: LogFields, fn: () => T): T {
  return context.run({ ...context.getStore(), ...fields }, fn)
}

export const currentLogContext = (): Readonly<LogFields> | undefined => context.getStore()
