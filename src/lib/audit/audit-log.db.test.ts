import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { withLogContext } from '@/lib/observability/log'
import { supabaseAdmin } from '@/lib/supabase/admin'
import { encrypt } from '@/lib/whatsapp/encryption'
import { admin, createApiKey, createChat, createCompany, dropCompany, inRollback, must, type Company } from '@/test/db/harness'
import { recordAudit } from './record'

let company: Company
let other: Company

beforeAll(async () => {
  company = await createCompany('audit')
  other = await createCompany('audit-b')
})
afterAll(async () => {
  await dropCompany(company)
  await dropCompany(other)
})

interface Row { action: string; actor_user_id: string | null; actor_name: string | null; target_id: string; details: Record<string, unknown> }
const trail = async (action: string, from = company) =>
  (await must(admin.from('audit_log').select('action, actor_user_id, actor_name, target_id, details')
    .eq('account_id', from.accountId).eq('action', action).order('id'))) as Row[]
const last = async (action: string) => (await trail(action)).at(-1)

describe('registro de auditoría (OBS-006)', () => {
  it('un cambio de rol deja autor, persona y valores', async () => {
    const { agent, owner } = company.members
    await must(owner.client.rpc('set_member_role', { p_user_id: agent.userId, p_new_role: 'viewer' }))
    expect(await last('member.role_changed')).toMatchObject({
      actor_user_id: owner.userId, target_id: agent.userId, details: { from: 'agent', to: 'viewer' },
    })
    expect((await last('member.role_changed'))?.actor_name).toBeTruthy()
    await must(owner.client.rpc('set_member_role', { p_user_id: agent.userId, p_new_role: 'agent' }))
  })

  it('un cambio de permisos deja autor', async () => {
    const { owner } = company.members
    await must(owner.client.rpc('set_workspace_role_permission', {
      target_account_id: company.accountId, target_role: 'supervisor', target_permission: 'contacts.export', target_allowed: true,
    }))
    expect(await last('permission.created')).toMatchObject({
      actor_user_id: owner.userId, details: { role: 'supervisor', permission: 'contacts.export', allowed: true },
    })
  })

  it('una baja y el traspaso de propiedad dejan autor', async () => {
    const { owner, supervisor, admin: manager } = other.members
    await must(owner.client.rpc('remove_account_member', { p_user_id: supervisor.userId }))
    expect((await trail('member.removed', other)).at(-1)).toMatchObject({
      actor_user_id: owner.userId, target_id: supervisor.userId, details: { role: 'supervisor' },
    })
    await must(owner.client.rpc('transfer_account_ownership', { p_new_owner_user_id: manager.userId }))
    expect((await trail('account.ownership_transferred', other)).at(-1)).toMatchObject({
      actor_user_id: owner.userId, target_id: manager.userId,
    })
  })

  it('una credencial nueva consta con autor y sin su valor', async () => {
    const { owner } = company.members
    const secret = encrypt('credencial nueva')
    await must(supabaseAdmin(owner.userId).from('whatsapp_config').update({ access_token: secret })
      .eq('account_id', company.accountId).select('id'))
    const row = await last('whatsapp.updated')
    expect(row).toMatchObject({ actor_user_id: owner.userId, details: { secrets_changed: ['access_token'] } })
    expect(JSON.stringify(row)).not.toContain(secret)
  })

  it('dentro de una ruta protegida el autor viaja solo', async () => {
    const { owner } = company.members
    await withLogContext({ userId: owner.userId }, async () => {
      await must(supabaseAdmin().from('ai_configs').insert({
        account_id: company.accountId, provider: 'openai', model: 'm', api_key: encrypt('k'),
      }).select('id'))
    })
    expect(await last('ai_config.created')).toMatchObject({
      actor_user_id: owner.userId, details: { provider: 'openai', secrets_changed: ['api_key'] },
    })
  })

  it('lo que hace el sistema no se atribuye a nadie', async () => {
    await createApiKey(company)
    expect(await last('api_key.created')).toMatchObject({ actor_user_id: null })
  })

  it('una actualización sin nada sensible no deja fila', async () => {
    const before = (await trail('whatsapp.updated')).length
    await must(admin.from('whatsapp_config').update({ status: 'connected', phone_number_id: company.line })
      .eq('account_id', company.accountId).select('id'))
    expect(await trail('whatsapp.updated')).toHaveLength(before)
  })

  it('borrar un chat y exportar constan', async () => {
    const { owner } = company.members
    const chat = await createChat(company)
    await must(supabaseAdmin(owner.userId).from('conversations').delete().eq('id', chat.conversationId).select('id'))
    expect(await last('conversation.deleted')).toMatchObject({ actor_user_id: owner.userId, target_id: chat.conversationId })
    await recordAudit({ accountId: company.accountId, userId: owner.userId }, 'contacts.exported', { rows: 3 })
    expect(await last('contacts.exported')).toMatchObject({ actor_user_id: owner.userId, details: { rows: 3 } })
  })

  it('una sesión no puede hacerse pasar por otra persona', async () => {
    await inRollback(async (db, as) => {
      await db.query("select set_config('request.headers', $1, true)", [
        JSON.stringify({ 'x-wacrm-actor': company.members.admin.userId }),
      ])
      await as(company.members.owner.userId)
      await db.query("select public.set_member_role($1, 'viewer')", [company.members.agent.userId])
      await db.query('reset role')
      const { rows } = await db.query(
        "select actor_user_id from public.audit_log where account_id = $1 and action = 'member.role_changed' order by id desc limit 1",
        [company.accountId],
      )
      expect(rows[0].actor_user_id).toBe(company.members.owner.userId)
    })
  })

  it('solo lo lee el propietario de esa empresa', async () => {
    const read = (from: Company, role: 'owner' | 'admin' | 'agent') =>
      must(from.members[role].client.from('audit_log').select('id').eq('account_id', company.accountId))
    expect((await read(company, 'owner')).length).toBeGreaterThan(0)
    expect(await read(company, 'admin')).toHaveLength(0)
    expect(await read(company, 'agent')).toHaveLength(0)
    expect(await read(other, 'owner')).toHaveLength(0)
  })

  it('nadie lo modifica desde la API, tampoco con la clave de servicio', async () => {
    for (const client of [company.members.owner.client, admin]) {
      const change = await client.from('audit_log').update({ action: 'x.y' }).eq('account_id', company.accountId)
      const removal = await client.from('audit_log').delete().eq('account_id', company.accountId)
      const addition = await client.from('audit_log').insert({ account_id: company.accountId, action: 'x.y' })
      expect([change.error?.code, removal.error?.code, addition.error?.code]).toEqual(['42501', '42501', '42501'])
    }
    const forged = await company.members.owner.client.rpc('record_audit_event', {
      p_account: company.accountId, p_actor: company.members.admin.userId, p_action: 'x.y',
    })
    expect(forged.error).not.toBeNull()
  })

  it('borrar una empresa con credenciales y chats sigue siendo posible', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const gone = await createCompany('audit-gone')
    await createChat(gone)
    await must(admin.from('accounts').delete().eq('id', gone.accountId).select('id'))
    expect(await must(admin.from('audit_log').select('id').eq('account_id', gone.accountId))).toHaveLength(0)
    await dropCompany(gone)
  })
})
