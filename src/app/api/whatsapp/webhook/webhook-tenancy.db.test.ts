// Un aviso firmado por la aplicación de una empresa solo cambia lo suyo
// (UPS-008). Rutas reales, firma real y base real.
import crypto from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'

import { encrypt } from '@/lib/whatsapp/encryption'
import { admin, createCompany, dropCompany, must, type Company } from '@/test/db/harness'

let pending: Promise<void> | undefined
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: (run: () => Promise<void>) => {
    pending = run()
  },
}))

import { POST as sharedWebhook } from './route'
import { POST as accountWebhook } from './[token]/route'

const unique = Date.now()
const WABA_A = `waba-a-${unique}`
const WABA_B = `waba-b-${unique}`
const SECRET_B = 'synthetic-app-secret-b'

let a: Company
let b: Company
beforeAll(async () => {
  a = await createCompany('waba-a')
  b = await createCompany('waba-b')
  await configure(a, { waba_id: WABA_A })
  await configure(b, { waba_id: WABA_B, meta_app_secret_encrypted: encrypt(SECRET_B) })
})
afterAll(async () => {
  await dropCompany(a)
  await dropCompany(b)
})

const configure = (company: Company, patch: Record<string, unknown>) =>
  must(admin.from('whatsapp_config').update(patch).eq('account_id', company.accountId).select('id'))

let templateId: string
beforeEach(async () => {
  templateId = `${unique}${Math.floor(Math.random() * 1e6)}`
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  await must(admin.from('message_templates').delete().in('account_id', [a.accountId, b.accountId]).select('id'))
  for (const company of [a, b]) {
    await must(
      admin
        .from('message_templates')
        .insert({
          account_id: company.accountId,
          user_id: company.ownerId,
          name: 'promo',
          language: 'es',
          body_text: 'Hola',
          status: 'APPROVED',
          quality_score: 'GREEN',
          meta_template_id: templateId,
        })
        .select('id'),
    )
  }
})

const template = (company: Company) =>
  must(
    admin
      .from('message_templates')
      .select('status, rejection_reason, quality_score')
      .eq('account_id', company.accountId)
      .single(),
  )
const UNTOUCHED = { status: 'APPROVED', rejection_reason: null, quality_score: 'GREEN' }
const REJECTED = { status: 'REJECTED', rejection_reason: 'No cumple', quality_score: 'RED' }

const events = (wabaId: string) => ({
  entry: [
    {
      id: wabaId,
      changes: [
        {
          field: 'message_template_status_update',
          value: { event: 'REJECTED', message_template_id: templateId, reason: 'No cumple' },
        },
        {
          field: 'message_template_quality_update',
          value: { message_template_id: templateId, new_quality_score: 'RED' },
        },
      ],
    },
  ],
})

async function deliver(secret: string, body: unknown, company?: Company) {
  const raw = JSON.stringify(body)
  const signature = crypto.createHmac('sha256', secret).update(raw).digest('hex')
  const request = new Request('http://localhost/api/whatsapp/webhook', {
    method: 'POST',
    headers: { 'x-hub-signature-256': `sha256=${signature}` },
    body: raw,
  })
  const response = company
    ? await accountWebhook(request, { params: Promise.resolve({ token: `t-${company.line}` }) })
    : await sharedWebhook(request)
  expect(response.status).toBe(200)
  await pending
}

describe('eventos de plantilla', () => {
  test('actualizan la plantilla de la empresa dueña de la WABA y ninguna otra', async () => {
    await deliver(process.env.META_APP_SECRET!, events(WABA_A))

    expect(await template(a)).toEqual(REJECTED)
    expect(await template(b)).toEqual(UNTOUCHED)
  })

  test('con aplicación propia, valen los de su WABA', async () => {
    await deliver(SECRET_B, events(WABA_B), b)

    expect(await template(b)).toEqual(REJECTED)
    expect(await template(a)).toEqual(UNTOUCHED)
  })

  test('los de una WABA conectada con otra aplicación se descartan', async () => {
    await deliver(SECRET_B, events(WABA_A), b)

    expect(await template(a)).toEqual(UNTOUCHED)
    expect(await template(b)).toEqual(UNTOUCHED)
  })

  test('compartir WABA no da acceso a la empresa que usa otra aplicación', async () => {
    await configure(b, { waba_id: WABA_A })
    try {
      await deliver(SECRET_B, events(WABA_A), b)
    } finally {
      await configure(b, { waba_id: WABA_B })
    }

    expect(await template(a)).toEqual(UNTOUCHED)
    expect(await template(b)).toEqual(REJECTED)
  })

  test('una empresa sin WABA guardada no recibe cambios', async () => {
    await configure(a, { waba_id: null })
    try {
      await deliver(process.env.META_APP_SECRET!, events(WABA_A))
    } finally {
      await configure(a, { waba_id: WABA_A })
    }

    expect(await template(a)).toEqual(UNTOUCHED)
  })
})
