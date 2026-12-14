/**
 * Create Danitha Digital site/widget on Owner A; move Harbor Homes to Owner B.
 * Does NOT touch ai_configs, system prompts, API keys, or knowledge documents.
 */
import { createClient } from '@supabase/supabase-js'
import { randomBytes } from 'node:crypto'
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

const ACCOUNT_A = '466b826b-8120-40f1-8cd0-577b33ddf511' // baseline-owner-a — Danitha Digital AI/KB
const ACCOUNT_B = '72fb922a-9de0-4a57-b427-e768a92c0cb3' // baseline-owner-b — Harbor Homes fictional
const OWNER_B = '2560ada4-3e9c-4b1d-976a-f454aa2d3390'
const OLD_PUBLIC = 'wg_e89c093835c2177921a96548'

function newPublicId() {
  return `wg_${randomBytes(12).toString('hex')}`
}

// 1) Deactivate Harbor Homes on account A (keep row for history; stop serving Danitha AI)
const { data: oldWidget } = await db
  .from('website_widgets')
  .select('*')
  .eq('public_id', OLD_PUBLIC)
  .maybeSingle()

if (oldWidget && oldWidget.account_id === ACCOUNT_A) {
  await db
    .from('website_widgets')
    .update({
      is_active: false,
      name: 'Harbor Homes (moved — inactive on Danitha account)',
      ai_enabled: false,
      reply_mode: 'human_only',
    })
    .eq('id', oldWidget.id)
}

// 2) Create Harbor Homes fictional site+widget on account B (no AI/KB)
let harborSiteId
const { data: existingHarborSite } = await db
  .from('website_sites')
  .select('id')
  .eq('account_id', ACCOUNT_B)
  .eq('name', 'Harbor Homes Demo')
  .maybeSingle()

if (existingHarborSite) {
  harborSiteId = existingHarborSite.id
} else {
  const { data: site, error } = await db
    .from('website_sites')
    .insert({
      account_id: ACCOUNT_B,
      name: 'Harbor Homes Demo',
      created_by: OWNER_B,
    })
    .select('id')
    .single()
  if (error) throw new Error(error.message)
  harborSiteId = site.id
}

const { data: existingHarborWidget } = await db
  .from('website_widgets')
  .select('public_id')
  .eq('account_id', ACCOUNT_B)
  .eq('name', 'Harbor Homes Chat')
  .maybeSingle()

let harborPublicId = existingHarborWidget?.public_id
if (!harborPublicId) {
  harborPublicId = newPublicId()
  const { error } = await db.from('website_widgets').insert({
    account_id: ACCOUNT_B,
    site_id: harborSiteId,
    public_id: harborPublicId,
    name: 'Harbor Homes Chat',
    brand_name: 'Harbor Homes',
    brand_color: '#0f766e',
    welcome_message:
      'Welcome to Harbor Homes. Ask about apartments, visits, or leave your contact details.',
    allowed_origins: [
      'http://localhost:3000',
      'http://127.0.0.1:4173',
      'http://localhost:4173',
    ],
    reply_mode: 'hybrid',
    ai_enabled: true,
    suggested_questions: [
      'What floor plans are available?',
      'How can I schedule a site visit?',
      'Speak to a human',
    ],
    continue_whatsapp_enabled: true,
    is_active: true,
    created_by: OWNER_B,
  })
  if (error) throw new Error(error.message)
}

// 3) Danitha Digital site + widget on account A
const { data: ownerA } = await db
  .from('accounts')
  .select('owner_user_id')
  .eq('id', ACCOUNT_A)
  .single()

let danithaSiteId
const { data: existingDanithaSite } = await db
  .from('website_sites')
  .select('id')
  .eq('account_id', ACCOUNT_A)
  .eq('name', 'Danitha Digital')
  .maybeSingle()

if (existingDanithaSite) {
  danithaSiteId = existingDanithaSite.id
} else {
  const { data: site, error } = await db
    .from('website_sites')
    .insert({
      account_id: ACCOUNT_A,
      name: 'Danitha Digital',
      created_by: ownerA.owner_user_id,
    })
    .select('id')
    .single()
  if (error) throw new Error(error.message)
  danithaSiteId = site.id
}

const suggested = [
  'Digital Marketing & Lead Generation',
  'Website & App Development',
  'AI Chatbots & WhatsApp Automation',
  'AI Agents & Business Automation',
  'CRM Integration',
  'Corporate Training & Consulting',
  'Request a Demo',
  'Speak to Our Team',
]

const welcome =
  'Hello! Welcome to Danitha Digital. We help businesses grow through Digital Marketing, Website Development, AI Chatbots, WhatsApp Automation and Custom Software Solutions. How can I help you today?'

const origins = [
  'https://danithadigital.com',
  'https://www.danithadigital.com',
  'http://localhost:3000',
  'http://127.0.0.1:4174',
  'http://localhost:4174',
  'http://127.0.0.1:4173',
  'http://localhost:4173',
]

const { data: existingDanithaWidget } = await db
  .from('website_widgets')
  .select('*')
  .eq('account_id', ACCOUNT_A)
  .eq('name', 'Danitha Digital AI Assistant')
  .maybeSingle()

let danithaPublicId
if (existingDanithaWidget) {
  danithaPublicId = existingDanithaWidget.public_id
  const { error } = await db
    .from('website_widgets')
    .update({
      site_id: danithaSiteId,
      brand_name: 'Danitha Digital Business Assistant',
      brand_color: '#1d4ed8',
      logo_url: 'https://danithadigital.com/assets/images/danitha-logo.webp',
      welcome_message: welcome,
      allowed_origins: origins,
      reply_mode: 'hybrid',
      ai_enabled: true,
      suggested_questions: suggested,
      continue_whatsapp_enabled: true,
      contact_fields: ['name', 'email', 'phone', 'company'],
      is_active: true,
      offline_message:
        'Our team will reply shortly. You can also email manohar@danithadigital.com.',
    })
    .eq('id', existingDanithaWidget.id)
  if (error) throw new Error(error.message)
} else {
  danithaPublicId = newPublicId()
  const { error } = await db.from('website_widgets').insert({
    account_id: ACCOUNT_A,
    site_id: danithaSiteId,
    public_id: danithaPublicId,
    name: 'Danitha Digital AI Assistant',
    brand_name: 'Danitha Digital Business Assistant',
    brand_color: '#1d4ed8',
    logo_url: 'https://danithadigital.com/assets/images/danitha-logo.webp',
    welcome_message: welcome,
    allowed_origins: origins,
    reply_mode: 'hybrid',
    ai_enabled: true,
    suggested_questions: suggested,
    continue_whatsapp_enabled: true,
    contact_fields: ['name', 'email', 'phone', 'company'],
    is_active: true,
    offline_message:
      'Our team will reply shortly. You can also email manohar@danithadigital.com.',
    created_by: ownerA.owner_user_id,
  })
  if (error) throw new Error(error.message)
}

// Rename account A for clarity (UI only)
await db
  .from('accounts')
  .update({ name: 'Danitha Digital' })
  .eq('id', ACCOUNT_A)

await db
  .from('accounts')
  .update({ name: 'Harbor Homes Demo' })
  .eq('id', ACCOUNT_B)

console.log(
  JSON.stringify(
    {
      danitha: {
        account: 'Danitha Digital',
        owner: 'baseline-owner-a@danithadigital.com',
        publicId: danithaPublicId,
        demoUrl: `http://127.0.0.1:4174/?w=${danithaPublicId}&base=http://localhost:3000`,
        embedUrl: `http://localhost:3000/widget/${danithaPublicId}/embed`,
      },
      harborHomes: {
        account: 'Harbor Homes Demo',
        owner: 'baseline-owner-b@danithadigital.com',
        publicId: harborPublicId,
        isolated: true,
        note: 'No Danitha KB/AI on this account',
      },
      oldHarborOnDanithaAccount: {
        publicId: OLD_PUBLIC,
        active: false,
      },
      aiConfigsTouched: false,
      knowledgeDocsTouched: false,
    },
    null,
    2,
  ),
)
