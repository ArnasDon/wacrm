import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { Client } from 'pg'
import { createCompany, dropCompany, admin, must, provider, inRollback, type Company } from '@/test/db/harness'

const ctx = vi.hoisted(() => ({ current: null as unknown }))
vi.mock('@/lib/auth/account', async (original) => ({
  ...(await original<typeof import('@/lib/auth/account')>()),
  requireRole: async () => ctx.current,
}))

let company: Company
beforeAll(async () => {
  company = await createCompany('health')
  const now = new Date().toISOString()
  const { CRONS } = await import('@/lib/observability/crons')
  await must(admin.from('cron_heartbeats').upsert(CRONS.map(({ name }) => ({
    name, last_run_at: now, last_ok_at: now, consecutive_failures: 0, oldest_pending_at: null,
  }))).select('name'))
})
afterAll(() => dropCompany(company))
beforeEach(() => {
  // Each case with its own cache.
  vi.resetModules()
  provider.reset()
  for (const method of ['log', 'warn', 'error'] as const) vi.spyOn(console, method).mockImplementation(() => {})
})
afterEach(() => vi.unstubAllEnvs())

const call = async (path: 'health' | 'operations', secret?: string) => {
  const { GET } = path === 'health' ? await import('./route') : await import('./operations/route')
  return GET(new Request('http://localhost/', { headers: secret ? { 'x-cron-secret': secret } : {} }))
}
async function sql(text: string) {
  const db = new Client({ connectionString: process.env.TEST_DB_URL })
  await db.connect()
  await db.query(text).finally(() => db.end())
}

describe('/api/health', () => {
  it('responde con la base y el esquema al día, sin contar nada a quien no tiene el secreto', async () => {
    for (const secret of [undefined, 'otro']) {
      const response = await call('health', secret)
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ status: 'ok' })
    }
  })

  it('con el secreto da versión de esquema y tareas', async () => {
    const body = await (await call('health', 'test-cron-secret')).json()
    expect(body.schema).toMatchObject({ missing: [], applied: body.schema.expected })
    expect(body.snapshot.crons.length).toBeGreaterThan(0)
  })

  it('con una migración pendiente no está lista', async () => {
    await sql("DELETE FROM public.schema_release WHERE version = '081'")
    try {
      const response = await call('health')
      expect(response.status).toBe(503)
      expect(await response.json()).toEqual({ status: 'unavailable' })
    } finally {
      await sql("INSERT INTO public.schema_release (version, bundle) VALUES ('081', 'test')")
    }
  })

  it('con la base caída responde 503 y el proceso sigue vivo', async () => {
    provider.dbFail = () => true
    expect((await call('health')).status).toBe(503)
    const { GET } = await import('./live/route')
    expect(GET().status).toBe(200)
  })

  it('una tarea detenida no saca al servidor de servicio, pero sí avisa', async () => {
    await must(admin.from('cron_heartbeats').update({ last_run_at: new Date(Date.now() - 5 * 60_000).toISOString() })
      .eq('name', 'calls').select('name'))
    expect((await call('health')).status).toBe(200)
    const response = await call('operations')
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ status: 'attention' })
    const detail = await (await call('operations', 'test-cron-secret')).json()
    expect(detail.alerts).toEqual([expect.objectContaining({ code: 'cron_stopped:calls' })])
    await must(admin.from('cron_heartbeats').update({ last_run_at: new Date().toISOString() }).eq('name', 'calls').select('name'))
  })
})

describe('puente de la versión anterior (OPS-007, AUTHZ-012)', () => {
  it('el catálogo dice si está abierto', async () => {
    await inRollback(async (db) => {
      const open = async () => (await db.query('select public.operations_snapshot() as s')).rows[0].s.compat_bridge_open
      expect(await open()).toBe(false)
      await db.query('grant select on public.ai_configs to authenticated')
      expect(await open()).toBe(true)
      await db.query('revoke select on public.ai_configs from authenticated')
      await db.query('create policy whatsapp_config_select_compat on public.whatsapp_config for select to authenticated using (true)')
      expect(await open()).toBe(true)
    })
  })

  it('solo lo ve la empresa que opera la instalación', async () => {
    await sql('GRANT SELECT ON public.ad_accounts TO authenticated')
    try {
      ctx.current = { accountId: company.accountId, userId: company.ownerId, role: 'owner', supabase: company.members.owner.client }
      const notices = async () => {
        const { GET } = await import('./notices/route')
        return (await (await GET(new Request('http://localhost/'))).json()).notices.map(({ code }: { code: string }) => code)
      }
      expect(await notices()).toEqual([])
      vi.stubEnv('OPERATOR_ACCOUNT_ID', company.accountId)
      expect(await notices()).toEqual(['compat_bridge_open'])
    } finally {
      await sql(`REVOKE SELECT ON public.ad_accounts FROM authenticated;
        GRANT SELECT (id, account_id, platform, external_id, name, currency, token_expires_at, status, last_error,
          last_synced_at, created_by, created_at, updated_at, timezone) ON public.ad_accounts TO authenticated`)
    }
  })
})

it('avisa al propietario si los anuncios llevan más de 48 horas sin sincronizar (OPS-003)', async () => {
  ctx.current = { accountId: company.accountId, userId: company.ownerId, role: 'owner', supabase: company.members.owner.client }
  const { GET } = await import('./notices/route')
  const notices = async () => (await (await GET(new Request('http://localhost/'))).json()).notices
  const at = (hours: number) => ({ last_synced_at: new Date(Date.now() - hours * 3600_000).toISOString() })
  const row = await must(admin.from('ad_accounts').insert({
    account_id: company.accountId, platform: 'meta', external_id: 'act_9', name: 'x', currency: 'USD', ...at(47),
  }).select('id').single())
  expect(await notices()).toEqual([])
  await must(admin.from('ad_accounts').update(at(49)).eq('id', row.id).select('id'))
  expect(await notices()).toEqual([{ code: 'ads_sync_stale' }])
})
