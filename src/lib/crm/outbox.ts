import type { SupabaseClient } from '@supabase/supabase-js'
import { encrypt, decrypt } from '@/lib/whatsapp/encryption'

export interface CrmDestinationRow {
  id: string
  account_id: string
  name: string
  is_active: boolean
  method: 'POST' | 'PUT' | 'PATCH'
  create_url: string
  update_url: string | null
  auth_type: 'none' | 'bearer' | 'api_key' | 'basic'
  auth_secret: string | null
  headers: Record<string, string>
  field_mappings: { from: string; to: string }[]
  static_values: Record<string, unknown>
  response_id_path: string | null
}

function getPath(obj: unknown, path: string): unknown {
  if (!path) return undefined
  return path.split('.').reduce<unknown>((acc, key) => {
    if (acc && typeof acc === 'object' && key in (acc as object)) {
      return (acc as Record<string, unknown>)[key]
    }
    return undefined
  }, obj)
}

function mapEnquiryPayload(
  enquiry: Record<string, unknown>,
  dest: CrmDestinationRow,
): Record<string, unknown> {
  const payload: Record<string, unknown> = { ...dest.static_values }
  for (const m of dest.field_mappings || []) {
    if (!m?.from || !m?.to) continue
    payload[m.to] = enquiry[m.from]
  }
  if (Object.keys(payload).length === 0) {
    // Sensible default mapping when none configured
    return {
      enquiry_number: enquiry.enquiry_number,
      name: enquiry.name,
      email: enquiry.email,
      phone: enquiry.phone,
      requirement: enquiry.requirement,
      channel: enquiry.channel,
      qualification_status: enquiry.qualification_status,
      source: enquiry.source,
    }
  }
  return payload
}

function buildAuthHeaders(dest: CrmDestinationRow): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(dest.headers || {}),
  }
  if (!dest.auth_secret || dest.auth_type === 'none') return headers
  let secret: string
  try {
    secret = decrypt(dest.auth_secret)
  } catch {
    return headers
  }
  if (dest.auth_type === 'bearer') headers.Authorization = `Bearer ${secret}`
  if (dest.auth_type === 'api_key') headers['X-API-Key'] = secret
  if (dest.auth_type === 'basic') {
    headers.Authorization = `Basic ${Buffer.from(secret).toString('base64')}`
  }
  return headers
}

/** SSRF guard: only https (or http localhost for mock/dev). */
export function assertSafeCrmUrl(raw: string): URL {
  const u = new URL(raw)
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1'))) {
    throw new Error('CRM URL must be https (or http://localhost for local mock)')
  }
  if (u.username || u.password) throw new Error('CRM URL must not embed credentials')
  return u
}

export async function enqueueEnquiryDelivery(
  db: SupabaseClient,
  opts: {
    accountId: string
    enquiryId: string
    operation: 'create' | 'update'
  },
): Promise<number> {
  const { data: destinations } = await db
    .from('crm_destinations')
    .select('*')
    .eq('account_id', opts.accountId)
    .eq('is_active', true)

  if (!destinations?.length) return 0

  const { data: enquiry } = await db
    .from('enquiries')
    .select('*')
    .eq('id', opts.enquiryId)
    .eq('account_id', opts.accountId)
    .single()
  if (!enquiry) return 0

  let queued = 0
  for (const dest of destinations as CrmDestinationRow[]) {
    const op =
      opts.operation === 'update' && dest.update_url ? 'update' : 'create'
    const idempotencyKey = `${opts.enquiryId}:${op}:${dest.id}`
    const payload = mapEnquiryPayload(enquiry as Record<string, unknown>, dest)
    const { error } = await db.from('crm_delivery_outbox').upsert(
      {
        account_id: opts.accountId,
        destination_id: dest.id,
        enquiry_id: opts.enquiryId,
        operation: op,
        idempotency_key: idempotencyKey,
        payload,
        status: 'pending',
        next_attempt_at: new Date().toISOString(),
      },
      { onConflict: 'destination_id,idempotency_key', ignoreDuplicates: true },
    )
    if (!error) queued += 1
  }
  return queued
}

export async function processCrmOutboxBatch(
  db: SupabaseClient,
  limit = 10,
): Promise<{ processed: number; delivered: number; failed: number }> {
  const { data: rows } = await db
    .from('crm_delivery_outbox')
    .select('*, destination:crm_destinations(*)')
    .in('status', ['pending', 'failed'])
    .lte('next_attempt_at', new Date().toISOString())
    .order('next_attempt_at', { ascending: true })
    .limit(limit)

  let processed = 0
  let delivered = 0
  let failed = 0

  for (const row of rows ?? []) {
    processed += 1
    const dest = row.destination as CrmDestinationRow | null
    if (!dest || !dest.is_active) {
      await db
        .from('crm_delivery_outbox')
        .update({ status: 'dead', last_error: 'Destination inactive' })
        .eq('id', row.id)
      failed += 1
      continue
    }

    try {
      const url =
        row.operation === 'update' && dest.update_url
          ? assertSafeCrmUrl(dest.update_url)
          : assertSafeCrmUrl(dest.create_url)

      const res = await fetch(url.toString(), {
        method: dest.method,
        headers: {
          ...buildAuthHeaders(dest),
          'Idempotency-Key': row.idempotency_key,
        },
        body: JSON.stringify(row.payload),
        redirect: 'error',
      })

      if (res.status === 429 || res.status >= 500) {
        const attempt = (row.attempt_count ?? 0) + 1
        const dead = attempt >= (row.max_attempts ?? 8)
        const retryAfter = res.headers.get('Retry-After')
        const delaySec = retryAfter ? Number(retryAfter) || 60 : Math.min(3600, 2 ** attempt)
        await db
          .from('crm_delivery_outbox')
          .update({
            status: dead ? 'dead' : 'failed',
            attempt_count: attempt,
            next_attempt_at: new Date(Date.now() + delaySec * 1000).toISOString(),
            last_error: `HTTP ${res.status}`,
          })
          .eq('id', row.id)
        failed += 1
        continue
      }

      if (!res.ok) {
        // Permanent 4xx (except 429)
        await db
          .from('crm_delivery_outbox')
          .update({
            status: 'dead',
            attempt_count: (row.attempt_count ?? 0) + 1,
            last_error: `HTTP ${res.status}`,
          })
          .eq('id', row.id)
        failed += 1
        continue
      }

      let externalId: string | null = null
      try {
        const json = await res.json()
        const path = dest.response_id_path || 'id'
        const val = getPath(json, path)
        if (val != null) externalId = String(val)
      } catch {
        /* non-json ok */
      }

      await db
        .from('crm_delivery_outbox')
        .update({
          status: 'delivered',
          attempt_count: (row.attempt_count ?? 0) + 1,
          external_record_id: externalId,
          last_error: null,
        })
        .eq('id', row.id)

      if (externalId) {
        const { data: enquiry } = await db
          .from('enquiries')
          .select('external_crm_ids')
          .eq('id', row.enquiry_id)
          .maybeSingle()
        const map = {
          ...((enquiry?.external_crm_ids as Record<string, string>) || {}),
          [dest.id]: externalId,
        }
        await db
          .from('enquiries')
          .update({ external_crm_ids: map })
          .eq('id', row.enquiry_id)
      }

      delivered += 1
    } catch (err) {
      const attempt = (row.attempt_count ?? 0) + 1
      const dead = attempt >= (row.max_attempts ?? 8)
      await db
        .from('crm_delivery_outbox')
        .update({
          status: dead ? 'dead' : 'failed',
          attempt_count: attempt,
          next_attempt_at: new Date(Date.now() + Math.min(3600, 2 ** attempt) * 1000).toISOString(),
          last_error: err instanceof Error ? err.message : 'delivery failed',
        })
        .eq('id', row.id)
      failed += 1
    }
  }

  return { processed, delivered, failed }
}

export function encryptCrmSecret(plain: string): string {
  return encrypt(plain)
}
