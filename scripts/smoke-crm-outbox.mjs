/**
 * Enqueue + deliver latest enquiry to local mock CRM (not a live CRM).
 */
import { createClient } from '@supabase/supabase-js'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

function loadEnv() {
  const raw = readFileSync(resolve(process.cwd(), '.env.local'), 'utf8')
  const env = {}
  for (const line of raw.split(/\r?\n/)) {
    if (!line || line.startsWith('#')) continue
    const i = line.indexOf('=')
    if (i < 0) continue
    env[line.slice(0, i).trim()] = line.slice(i + 1).trim()
  }
  return env
}

const env = loadEnv()
const db = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
})

const { data: enquiry } = await db
  .from('enquiries')
  .select('*')
  .order('created_at', { ascending: false })
  .limit(1)
  .single()

const { data: dest } = await db
  .from('crm_destinations')
  .select('*')
  .eq('account_id', enquiry.account_id)
  .eq('is_active', true)
  .limit(1)
  .maybeSingle()

if (!dest) {
  console.error('No CRM destination')
  process.exit(1)
}

const payload = {
  enquiry_number: enquiry.enquiry_number,
  name: enquiry.name,
  email: enquiry.email,
  phone: enquiry.phone,
  requirement: enquiry.requirement,
  channel: enquiry.channel,
  qualification_status: enquiry.qualification_status,
  source: enquiry.source,
  ...(dest.static_values || {}),
}

const idempotencyKey = `${enquiry.id}:create:${dest.id}`
await db.from('crm_delivery_outbox').upsert(
  {
    account_id: enquiry.account_id,
    destination_id: dest.id,
    enquiry_id: enquiry.id,
    operation: 'create',
    idempotency_key: idempotencyKey,
    payload,
    status: 'pending',
    next_attempt_at: new Date().toISOString(),
  },
  { onConflict: 'destination_id,idempotency_key' },
)

const res = await fetch(dest.create_url, {
  method: dest.method || 'POST',
  headers: {
    'Content-Type': 'application/json',
    'Idempotency-Key': idempotencyKey,
  },
  body: JSON.stringify(payload),
})
const body = await res.json().catch(() => ({}))
if (!res.ok) {
  console.error('delivery failed', res.status, body)
  process.exit(1)
}

await db
  .from('crm_delivery_outbox')
  .update({
    status: 'delivered',
    external_record_id: body.id || null,
    attempt_count: 1,
    last_error: null,
  })
  .eq('idempotency_key', idempotencyKey)

if (body.id) {
  await db
    .from('enquiries')
    .update({
      external_crm_ids: { ...(enquiry.external_crm_ids || {}), [dest.id]: body.id },
    })
    .eq('id', enquiry.id)
}

console.log(
  JSON.stringify({
    mock: true,
    liveCrm: false,
    enquiry: enquiry.enquiry_number,
    externalId: body.id,
    destination: dest.name,
  }),
)
