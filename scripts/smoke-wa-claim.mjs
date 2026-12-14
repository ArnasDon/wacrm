/**
 * Simulate WhatsApp continue claim without Meta credentials.
 * Loads .env.local for service role; never prints secrets.
 */
import { createClient } from '@supabase/supabase-js'
import { createHash, createHmac, randomBytes } from 'node:crypto'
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

function hashToken(raw) {
  return createHash('sha256').update(raw, 'utf8').digest('hex')
}

const env = loadEnv()
const url = env.NEXT_PUBLIC_SUPABASE_URL
const key = env.SUPABASE_SERVICE_ROLE_KEY
if (!url || !key) {
  console.error('Missing Supabase env')
  process.exit(1)
}
const db = createClient(url, key, { auth: { persistSession: false } })

const WIDGET = process.env.WIDGET_PUBLIC_ID || 'wg_e89c093835c2177921a96548'

const { data: widget } = await db
  .from('website_widgets')
  .select('*')
  .eq('public_id', WIDGET)
  .single()
if (!widget) {
  console.error('widget missing')
  process.exit(1)
}

// Mint a continue ref the same way the API does
const raw = `dcwa_${randomBytes(18).toString('hex')}`
const { data: websiteConv } = await db
  .from('conversations')
  .select('id')
  .eq('account_id', widget.account_id)
  .eq('channel', 'website')
  .order('updated_at', { ascending: false })
  .limit(1)
  .maybeSingle()

if (!websiteConv) {
  console.error('no website conversation')
  process.exit(1)
}

const expires = new Date(Date.now() + 3600_000).toISOString()
const { error: linkErr } = await db.from('website_whatsapp_links').insert({
  account_id: widget.account_id,
  conversation_id: websiteConv.id,
  widget_id: widget.id,
  token_hash: hashToken(raw),
  expires_at: expires,
})
if (linkErr) {
  console.error('link insert failed', linkErr.message)
  process.exit(1)
}

// Create synthetic WhatsApp contact + conversation for claim target
const phone = `+1555${String(Date.now()).slice(-7)}`
const { data: owner } = await db
  .from('accounts')
  .select('owner_user_id')
  .eq('id', widget.account_id)
  .maybeSingle()

const { data: waContact, error: cErr } = await db
  .from('contacts')
  .insert({
    account_id: widget.account_id,
    user_id: owner?.owner_user_id,
    phone,
    name: 'WA Continue Visitor',
    wa_user_id: phone.replace(/\D/g, ''),
  })
  .select('id')
  .single()
if (cErr) {
  console.error('contact', cErr.message)
  process.exit(1)
}

const { data: waConv, error: wErr } = await db
  .from('conversations')
  .insert({
    account_id: widget.account_id,
    user_id: owner?.owner_user_id,
    contact_id: waContact.id,
    channel: 'whatsapp',
    status: 'open',
  })
  .select('id')
  .single()
if (wErr) {
  console.error('wa conv', wErr.message)
  process.exit(1)
}

// Dynamic import of claim helper via running the same SQL path inline
const tokenHash = hashToken(raw)
const { data: link } = await db
  .from('website_whatsapp_links')
  .select('*')
  .eq('token_hash', tokenHash)
  .maybeSingle()

if (!link || link.claimed_at) {
  console.error('link not claimable')
  process.exit(1)
}
if (link.account_id !== widget.account_id) {
  console.error('account mismatch')
  process.exit(1)
}

const { data: claimed } = await db
  .from('website_whatsapp_links')
  .update({
    claimed_at: new Date().toISOString(),
    claimed_contact_id: waContact.id,
  })
  .eq('id', link.id)
  .is('claimed_at', null)
  .select('id')
  .maybeSingle()

if (!claimed) {
  console.error('duplicate claim')
  process.exit(1)
}

const { data: enquiry } = await db
  .from('enquiries')
  .select('id, enquiry_number')
  .eq('account_id', widget.account_id)
  .eq('conversation_id', websiteConv.id)
  .maybeSingle()

if (enquiry) {
  await db
    .from('enquiries')
    .update({
      contact_id: waContact.id,
      channel: 'whatsapp',
      notes: `Linked from website chat (simulated claim ${raw.slice(0, 12)}…)`,
      updated_at: new Date().toISOString(),
    })
    .eq('id', enquiry.id)
}

await db.from('messages').insert({
  conversation_id: websiteConv.id,
  sender_type: 'bot',
  content_type: 'text',
  content_text:
    'Visitor continued on WhatsApp. Histories are preserved; agents can open both threads.',
  status: 'sent',
})

console.log(
  JSON.stringify({
    simulated: true,
    liveMeta: false,
    status: 'linked',
    websiteConversationId: websiteConv.id,
    whatsappConversationId: waConv.id,
    enquiry: enquiry?.enquiry_number ?? null,
    refPrefix: raw.slice(0, 14),
  }),
)

// unused import silence for hash tooling parity with app
void createHmac
