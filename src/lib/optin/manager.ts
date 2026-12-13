// src/lib/optin/manager.ts
//
// Opt-in / opt-out management — the compliance layer that keeps your
// number safe. Handles STOP/START keywords, records consent with an
// audit trail, and exposes helpers the broadcast sender uses to filter
// to ONLY opted-in contacts.

import { syncConsentTag } from './consent-tags'
import { createClient } from '@supabase/supabase-js'
import { detectOptOutKeyword } from '@/lib/opt-out'
import {
  buildOptInFields,
  buildOptOutFields,
  isOptedIn,
  isOptedOut,
  type OptInStatus,
} from './consent'

export type { OptInStatus }

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let _db: any = null
function db() {
  if (!_db) {
    _db = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
    )
  }
  return _db
}

/** Record an opt-in or opt-out, updating the contact + writing an audit row. */
export async function recordConsent(params: {
  userId: string
  contactId: string
  phone?: string
  event: 'opt_in' | 'opt_out'
  source: string
  note?: string
  /** The matched opt-out keyword (stored in contacts.opt_out_keyword). */
  keyword?: string | null
}): Promise<void> {
  const { userId, contactId, phone, event, source, note, keyword } = params
  const now = new Date().toISOString()

  // One helper per direction so opt_in_status, opt_out_at and opted_out_at
  // are always written together (A-14). Re-opt-in clears all opt-out markers.
  const patch =
    event === 'opt_in'
      ? buildOptInFields(source, new Date(now), note ?? `Explicit opt-in via ${source}`)
      : buildOptOutFields(keyword ?? null, new Date(now))

  const { error: updErr } = await db()
    .from('contacts')
    .update(patch)
    .eq('id', contactId)
    .eq('user_id', userId)
  if (updErr) {
    // Never swallow a failed opt-out: the caller must know consent was NOT recorded.
    throw new Error(`recordConsent failed: ${updErr.message}`)
  }

  // Display-only tag mirror. Never let it break consent recording.
  try {
    await syncConsentTag(db(), userId, [contactId], event === 'opt_in' ? 'opted_in' : 'opted_out')
  } catch { /* tags are cosmetic; opt_in_status is the source of truth */ }

  await db().from('optin_events').insert({
    user_id: userId,
    contact_id: contactId,
    phone: phone ?? null,
    event,
    source,
    note: note ?? null,
    created_at: now,
  })
}

/**
 * Inspect an inbound message for STOP/START intent. Returns the detected
 * event (or null). Uses the single keyword list in src/lib/opt-out.ts with
 * WHOLE-MESSAGE matching: "stop" opts out, "stopped being rude" does not,
 * and a plain "yes"/"ha" never re-subscribes anyone.
 */
export function detectConsentKeyword(text: string): 'opt_in' | 'opt_out' | null {
  const r = detectOptOutKeyword(text)
  if (r.isOptOut) return 'opt_out'
  if (r.isOptIn) return 'opt_in'
  return null
}

/**
 * Handle a consent keyword end-to-end from the webhook: record it and,
 * for opt-out, that's it (don't message them again). Returns true if a
 * keyword was handled (so the webhook can skip other processing).
 */
export async function handleInboundConsent(params: {
  userId: string
  contactId: string
  phone: string
  inboundText: string
}): Promise<boolean> {
  const event = detectConsentKeyword(params.inboundText)
  if (!event) return false
  await recordConsent({
    userId: params.userId,
    contactId: params.contactId,
    phone: params.phone,
    event,
    source: 'whatsapp_reply',
    keyword: detectOptOutKeyword(params.inboundText).keyword,
    note: `keyword: ${params.inboundText.slice(0, 40)}`,
  })
  return true
}

/**
 * SAFETY GUARD for broadcasts. Given a list of contactIds a user wants to
 * broadcast to, returns ONLY the ones that are opted in — plus a report
 * of who was filtered out and why. The broadcast sender MUST call this
 * and send only to `allowed`.
 */
export async function filterOptedInContacts(
  userId: string,
  contactIds: string[],
): Promise<{
  allowed: string[]
  blocked: { contactId: string; reason: string }[]
}> {
  if (contactIds.length === 0) return { allowed: [], blocked: [] }

  const { data: rows, error } = await db()
    .from('contacts')
    .select('id, opt_in_status, opted_out_at, opt_out_at')
    .eq('user_id', userId)
    .in('id', contactIds)

  if (error || !rows) {
    // Fail CLOSED — if we can't verify consent, send to no one.
    return { allowed: [], blocked: contactIds.map((c) => ({ contactId: c, reason: 'consent check failed' })) }
  }

  const allowed: string[] = []
  const blocked: { contactId: string; reason: string }[] = []
  for (const r of rows as { id: string; opt_in_status: string; opted_out_at?: string | null; opt_out_at?: string | null }[]) {
    if (isOptedIn(r)) {
      allowed.push(r.id)
    } else {
      blocked.push({ contactId: r.id, reason: `not opted in (${r.opt_in_status})` })
    }
  }
  return { allowed, blocked }
}

/**
 * PHONE-based broadcast guard (for routes that work with phone numbers
 * rather than contactIds, like the WhatsApp broadcast route).
 *
 * Given the phones a user wants to broadcast to, returns which are
 * allowed vs blocked. Strictness:
 *   - mode 'block_opted_out' (default): blocks ONLY phones whose contact
 *     is opted_out. Honors STOP (legally required) without breaking
 *     sends to not-yet-tagged contacts.
 *   - mode 'require_opted_in': allows ONLY phones whose contact is
 *     opted_in. REQUIRED for marketing templates (A-04).
 *
 * Matching is done on the raw phone plus its digits, to tolerate small
 * format differences between the broadcast list and the contacts table.
 */
export async function filterBroadcastPhones(
  userId: string,
  phones: string[],
  mode: 'block_opted_out' | 'require_opted_in' = 'block_opted_out',
): Promise<{
  allowed: string[]
  blocked: { phone: string; reason: string }[]
}> {
  if (phones.length === 0) return { allowed: [], blocked: [] }

  const digits = (s: string) => (s || '').replace(/\D/g, '')
  // The same person is written many ways: "+91 87078 79485", "918707879485",
  // "8707879485". They share their last 10 digits, so that is the identity.
  // (Matching on the whole string made a STOP recorded under one spelling
  // invisible to a send addressed to another.)
  const personKey = (s: string) => {
    const d = digits(s)
    return d.length > 10 ? d.slice(-10) : d
  }

  // Load only the contacts for the numbers being sent to, not the whole
  // tenant. The old query had no range, so it stopped at 1,000 rows: a
  // contact past row 1,000 looked "unknown", and for a utility template
  // unknown means allowed, so an opted-out (STOP) contact could be messaged.
  //
  // Candidates are picked by the last 4 digits (a suffix match, cheap and
  // tolerant of spaces earlier in the stored number); the exact identity
  // check is the personKey comparison below.
  const wantedKeys = new Set(phones.map(personKey))
  const suffixes = [...new Set([...wantedKeys].filter((k) => k.length >= 4).map((k) => k.slice(-4)))]

  type ContactRow = { phone: string; opt_in_status: string; opted_out_at?: string | null; opt_out_at?: string | null }
  const rows: ContactRow[] = []
  const CHUNK = 20 // keeps each request URL short and the result well under 1,000 rows
  for (let i = 0; i < suffixes.length; i += CHUNK) {
    const chunk = suffixes.slice(i, i + CHUNK)
    const { data, error } = await db()
      .from('contacts')
      .select('phone, opt_in_status, opted_out_at, opt_out_at')
      .eq('user_id', userId)
      .or(chunk.map((s) => `phone.like.%${s}`).join(','))
      .limit(1000)

    if (error) {
      // Fail closed only for the strict mode; for block_opted_out we can't
      // safely block, so allow (STOP handling still happened at inbound).
      if (mode === 'require_opted_in') {
        return { allowed: [], blocked: phones.map((p) => ({ phone: p, reason: 'consent check failed' })) }
      }
      return { allowed: phones, blocked: [] }
    }
    rows.push(...((data || []) as ContactRow[]))
  }

  // Build a status map keyed by person.
  // Collapse to one verdict per person. If ANY row for the number is opted out
  // the person is treated as opted out; opted_in only if no row says otherwise.
  const statusByDigits = new Map<string, string>()
  for (const r of rows) {
    const key = personKey(r.phone)
    if (!wantedKeys.has(key)) continue // matched only on the last 4 digits
    const effective = isOptedOut(r) ? 'opted_out' : r.opt_in_status
    const prev = statusByDigits.get(key)
    if (prev === 'opted_out') continue
    // A duplicate row with no recorded consent must never hide a real opt-in;
    // only an opt-out overrides opted_in.
    if (prev === 'opted_in' && effective !== 'opted_out') continue
    statusByDigits.set(key, effective)
  }

  const allowed: string[] = []
  const blocked: { phone: string; reason: string }[] = []
  for (const p of phones) {
    const status = statusByDigits.get(personKey(p)) // may be undefined (not a known contact)
    if (mode === 'require_opted_in') {
      if (status === 'opted_in') allowed.push(p)
      else blocked.push({ phone: p, reason: `not opted in (${status ?? 'unknown'})` })
    } else {
      // block_opted_out
      if (status === 'opted_out') blocked.push({ phone: p, reason: 'opted out' })
      else allowed.push(p)
    }
  }
  return { allowed, blocked }
}
