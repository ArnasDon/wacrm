import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { encrypt } from '@/lib/whatsapp/encryption'
import { GET } from '@/app/api/ads/sync/route'
import { admin, createChat, createCompany, dropCompany, must, provider, type Company } from '@/test/db/harness'
import { syncAllAdAccounts } from './sync'

const realFetch = globalThis.fetch
let company: Company
let contactId: string

beforeEach(async () => {
  provider.reset()
  for (const method of ['log', 'warn', 'error'] as const) vi.spyOn(console, method).mockImplementation(() => {})
  company = await createCompany('ads')
  contactId = (await createChat(company)).contactId
})
afterEach(() => dropCompany(company))

const connect = (externalId: string, extra: object = {}) =>
  must(admin.from('ad_accounts').insert({
    account_id: company.accountId, platform: 'meta', external_id: externalId, name: externalId, currency: 'USD',
    access_token_encrypted: encrypt(externalId), status: 'connected', ...extra,
  }).select('id').single())
const account = (externalId: string) =>
  must(admin.from('ad_accounts').select('status, last_error, last_synced_at').eq('account_id', company.accountId)
    .eq('external_id', externalId).single())

interface MetaDouble { down?: string[]; adsAnsweredBy?: string[]; adCampaign?: string }
/** Meta with one campaign per ad account. `down`: accounts whose calls fail. */
function meta({ down = [], adsAnsweredBy, adCampaign = 'camp_act_2' }: MetaDouble) {
  const ranges: Array<{ since: string; until: string }> = []
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = new URL(String(input))
    if (url.hostname !== 'graph.facebook.com') return realFetch(input, init)
    const token = new Headers(init?.headers).get('Authorization')!.slice(7)
    const [, , object, edge] = url.pathname.split('/')
    const refuse = () => Response.json({ error: { message: 'Temporarily unavailable', code: 2 } }, { status: 503 })
    if (edge && down.includes(object)) return refuse()
    if (edge === 'campaigns') {
      return Response.json({ data: [{ id: `camp_${object}`, name: object, objective: null, effective_status: 'ACTIVE', daily_budget: null }] })
    }
    if (edge === 'insights') {
      const range = JSON.parse(url.searchParams.get('time_range')!)
      ranges.push(range)
      return Response.json({ data: [{ campaign_id: `camp_${object}`, spend: '1', impressions: '1', clicks: '1', date_start: range.since, date_stop: range.since }] })
    }
    if (adsAnsweredBy && !adsAnsweredBy.includes(token)) return refuse()
    return Response.json({ name: 'ad', campaign: { id: adCampaign, name: 'C' } })
  })
  return ranges
}

describe('un fallo temporal de Meta (BIZ-010)', () => {
  it('la pasada siguiente recupera la cuenta, también desde el cron', async () => {
    await connect('act_1')
    meta({ down: ['act_1'] })
    const request = () => new Request('http://localhost/api/ads/sync', { headers: { 'x-cron-secret': 'test-cron-secret' } })
    expect((await GET(request())).status).toBe(500)
    expect(await account('act_1')).toMatchObject({ status: 'error', last_error: 'Temporarily unavailable' })

    vi.restoreAllMocks()
    meta({})
    expect(await syncAllAdAccounts(admin, company.accountId)).toMatchObject([{ error: null, campaignsSynced: 1 }])
    expect(await account('act_1')).toMatchObject({ status: 'connected', last_error: null })
  })

  it('una cuenta desconectada no se consulta', async () => {
    await connect('act_1', { status: 'disconnected' })
    meta({})
    expect(await syncAllAdAccounts(admin, company.accountId)).toEqual([])
  })
})

it('tras 55 días parada, una pasada pide todos los días, sin huecos ni repetirlos (OPS-003)', async () => {
  await connect('act_1', { last_synced_at: new Date(Date.now() - 55 * 86_400_000).toISOString() })
  const ranges = meta({})
  await syncAllAdAccounts(admin, company.accountId)
  const asked = ranges.flatMap(({ since, until }) => {
    const days: string[] = []
    for (let at = Date.parse(since); at <= Date.parse(until); at += 86_400_000) days.push(new Date(at).toISOString().slice(0, 10))
    return days
  })
  expect(asked).toHaveLength(new Set(asked).size)
  for (let ago = 0; ago <= 55; ago++) {
    expect(asked).toContain(new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10))
  }
})

describe('una empresa con dos cuentas publicitarias (COV-007)', () => {
  beforeEach(async () => {
    await must(admin.from('contacts').update({ source: 'meta_ads', source_ad_id: 'ad_1' }).eq('id', contactId).select('id'))
  })
  const campaign = async () =>
    (await must(admin.from('contacts').select('source_campaign_id').eq('id', contactId).single())).source_campaign_id
  const attempts = async () =>
    (await must(admin.from('ad_entities').select('attempts').eq('account_id', company.accountId).single())).attempts

  it.each([
    ['la propia va segunda, token con acceso a ambas', ['act_1', 'act_2'], undefined],
    ['la propia va primera', ['act_2', 'act_1'], undefined],
    ['la propia va segunda y la otra no tiene acceso', ['act_1', 'act_2'], ['act_2']],
  ])('se atribuye en la primera pasada: %s', async (_, order, adsAnsweredBy) => {
    for (const [i, externalId] of order.entries()) {
      await connect(externalId, { created_at: new Date(Date.now() - (10 - i) * 60_000).toISOString() })
    }
    meta({ adsAnsweredBy })
    const results = await syncAllAdAccounts(admin, company.accountId)
    expect(results.map((result) => result.error)).toEqual([null, null])
    expect(results.reduce((sum, result) => sum + result.adsResolved, 0)).toBe(1)
    expect(await campaign()).toBe('camp_act_2')
  })

  it('si la cuenta propia no respondió, el intento no cuenta', async () => {
    await connect('act_1')
    await connect('act_2')
    meta({ down: ['act_2'], adsAnsweredBy: ['act_1'], adCampaign: 'camp_act_2' })
    await syncAllAdAccounts(admin, company.accountId)
    expect(await campaign()).toBeNull()
    expect(await attempts()).toBe(0)
  })

  it('si respondieron todas y nadie lo conoce, sí cuenta', async () => {
    await connect('act_1')
    await connect('act_2')
    meta({ adsAnsweredBy: [] })
    await syncAllAdAccounts(admin, company.accountId)
    expect(await attempts()).toBe(1)
  })
})
