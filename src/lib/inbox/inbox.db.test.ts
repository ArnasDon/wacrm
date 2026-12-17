// La bandeja contra la base: los filtros del servidor son los de la pantalla,
// las páginas no se saltan nada y cada persona recibe lo que puede ver.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { admin, createCompany, dropCompany, must, ROLES, type Company } from '@/test/db/harness';
import type { Conversation } from '@/types';
import { CONVERSATION_SELECT, normalizeConversations } from './conversations';
import { changedConversations } from './load-conversations';
import { readPulse } from './pulse';
import type { InboxView } from './store';
import { matchesView } from './view';
import { cursorOf, viewPage } from './view-pages';

const CHATS = 330;
const signal = new AbortController().signal;
const everything: InboxView = {
  filter: 'all', queue: 'all', search: '', selectedTagIds: [], selectedCompany: null, unreplied: false, oldestFirst: false,
};

let company: Company;
let other: Company;
let tags: string[];
let all: Conversation[];
beforeAll(async () => {
  company = await createCompany('bandeja');
  other = await createCompany('bandeja-otra');
  const base = { account_id: company.accountId, user_id: company.ownerId };
  tags = (await must(admin.from('tags').insert(['VIP', 'Nuevo'].map((name) => ({ ...base, name, color: '#111111' }))).select('id'))).map((row) => row.id);
  const contacts = await must(admin.from('contacts').insert(Array.from({ length: CHATS }, (_, i) => ({
    ...base, phone: `51977${String(i).padStart(6, '0')}`,
    name: i % 7 === 0 ? `100% Ana_${i}` : `Cliente ${i}`, company: i % 5 === 0 ? ' Acme ' : null,
  }))).select('id, name'));
  await must(admin.from('contact_tags').insert(contacts.flatMap(({ id }, i) => [
    ...(i % 4 === 0 ? [{ contact_id: id, tag_id: tags[0] }] : []), ...(i % 6 === 0 ? [{ contact_id: id, tag_id: tags[1] }] : []),
  ])).select('id'));
  const { agent, admin: boss } = company.members;
  await must(admin.from('conversations').insert(contacts.map(({ id }, i) => ({
    ...base, contact_id: id, status: (['open', 'pending', 'closed'] as const)[i % 3],
    snoozed_until: i % 3 === 1 && i % 2 ? '2099-01-01T00:00:00Z' : null,
    assigned_agent_id: i % 4 === 1 ? agent.userId : i % 4 === 2 ? boss.userId : null,
    ai_autoreply_disabled: i % 8 === 0,
    last_message_text: i % 11 === 0 ? 'Precio del pedido' : 'Hola',
    // De siete en siete comparten la hora, y los últimos no tienen mensajes.
    last_message_at: i < 300 ? new Date(Date.UTC(2026, 10, 1, 0, Math.floor(i / 7))).toISOString() : null,
  }))).select('id'));
  all = [];
  for (const from of [0, 200]) {
    const rows = await must(admin.from('conversations').select(CONVERSATION_SELECT).eq('account_id', company.accountId).order('id').range(from, from + 199));
    all.push(...normalizeConversations(rows as never));
  }
  // Sin leer y con la última palabra del cliente: lo lleva la base.
  await must(admin.from('messages').insert(all.filter((_, i) => i % 9 === 0).map(({ id }) => ({
    conversation_id: id, sender_type: 'customer', content_type: 'text', content_text: 'Hola',
  }))).select('id'));
  for (const row of await must(admin.from('conversations').select('id, unread_count, last_inbox_sender').eq('account_id', company.accountId).gt('unread_count', 0))) {
    Object.assign(all.find(({ id }) => id === row.id)!, row);
  }
}, 120_000);
afterAll(async () => {
  await dropCompany(company);
  await dropCompany(other);
});

/** Every page, one after another. */
async function read(view: InboxView, db = company.members.agent.client) {
  const rows: Conversation[] = [];
  for (;;) {
    const page = await viewPage(db, view, rows.length ? cursorOf(rows.at(-1)!) : null, signal);
    rows.push(...page);
    if (page.length < 100) return rows;
  }
}

describe('los filtros del servidor son los de la pantalla (SCALE-002)', () => {
  const views: [string, () => Partial<InboxView>][] = [
    ['todo', () => ({})],
    ['abiertas', () => ({ filter: 'open' })],
    ['cerradas', () => ({ filter: 'closed' })],
    ['pospuestas', () => ({ filter: 'snoozed' })],
    ['sin leer', () => ({ filter: 'unread' })],
    ['mías', () => ({ queue: 'mine' })],
    ['sin asignar', () => ({ queue: 'unassigned' })],
    ['del equipo', () => ({ queue: 'team' })],
    ['de la IA', () => ({ queue: 'ai' })],
    ['sin responder', () => ({ unreplied: true })],
    ['con una etiqueta', () => ({ selectedTagIds: [tags[0]] })],
    ['con cualquiera de dos', () => ({ selectedTagIds: tags })],
    ['de una empresa', () => ({ selectedCompany: 'Acme' })],
    ['por nombre', () => ({ search: ' cliente 1' })],
    ['por teléfono', () => ({ search: '97700003' })],
    ['por el último mensaje', () => ({ search: 'PEDIDO' })],
    ['un porcentaje es un porcentaje', () => ({ search: '100%' })],
    ['un guion bajo también', () => ({ search: 'a_2' })],
    ['comas, paréntesis y comillas no rompen nada', () => ({ search: `a,(b)."c"\\'` })],
    ['todo a la vez', () => ({ filter: 'open', queue: 'unassigned', selectedTagIds: [tags[0]], search: 'a' })],
  ];
  it.each(views)('%s', async (_name, over) => {
    const view = { ...everything, ...over() };
    const expected = all.filter((row) => matchesView(row, view, { userId: company.members.agent.userId, hasAi: true }));
    const rows = await read(view);
    expect(rows.map(({ id }) => id).sort()).toEqual(expected.map(({ id }) => id).sort());
    const oldest = await read({ ...view, oldestFirst: true });
    expect(oldest.map(({ id }) => id)).toEqual(rows.map(({ id }) => id).reverse());
  });

  it('trae el contacto con sus etiquetas', async () => {
    const [row] = await read({ ...everything, selectedTagIds: [tags[0]] });
    expect(row.contact!.tags!.map(({ name }) => name)).toContain('VIP');
  });
});

describe('quién recibe qué', () => {
  it.each(ROLES)('el rol %s ve la bandeja de su empresa', async (role) => {
    const { client } = company.members[role];
    const pulse = (await readPulse(client, null))!;
    expect(pulse).toMatchObject({ initial: true, more: false, unread: all.filter((row) => row.unread_count > 0).length });
    expect(pulse.queues.all).toBe(CHATS);
    expect(pulse.queues.mine).toBe(all.filter((row) => row.assigned_agent_id === company.members[role].userId).length);
    expect(pulse.rows.map(({ id }) => id).sort()).toEqual(all.filter((row) => row.unread_count > 0).map(({ id }) => id).sort());
  });

  it('otra empresa no ve nada de esta', async () => {
    const db = other.members.owner.client;
    expect(await read(everything, db)).toEqual([]);
    expect(await changedConversations(db, '2000-01-01T00:00:00Z', signal)).toEqual([]);
    expect(await readPulse(db, null)).toMatchObject({ unread: 0, rows: [], queues: { all: 0 } });
    expect((await db.rpc('inbox_companies')).data).toEqual([]);
  });

  it('sin permiso para ver chats no hay chats, y la huella de acceso cambia', async () => {
    const db = company.members.viewer.client;
    const before = (await readPulse(db, null))!.access;
    expect((await readPulse(db, null))!.access).toBe(before);
    await must(admin.from('workspace_role_permissions').insert({
      account_id: company.accountId, role: 'viewer', permission: 'conversations.read', allowed: false,
    }).select('role'));
    try {
      const pulse = (await readPulse(db, null))!;
      expect(pulse).toMatchObject({ unread: 0, rows: [], queues: { all: 0 } });
      expect(pulse.access).not.toBe(before);
      expect(await read(everything, db)).toEqual([]);
    } finally {
      await admin.from('workspace_role_permissions').delete().eq('account_id', company.accountId);
    }
  });

  it('nadie sin sesión', async () => {
    const { anonClient } = await import('@/test/db/harness');
    for (const name of ['inbox_pulse', 'inbox_page', 'inbox_companies', 'dashboard_metrics']) {
      expect((await anonClient().rpc(name)).error?.code).toBe('42501');
    }
  });
});

describe('lo que cambió', () => {
  it('un chat, su contacto o una etiqueta nueva', async () => {
    const db = company.members.agent.client;
    const { at } = (await readPulse(db, null))!;
    const since = new Date(at).toISOString();
    const [a, b, c] = all.filter((row) => !row.contact!.tags!.length);
    await must(admin.from('conversations').update({ status: 'closed' }).eq('id', a.id).select('id'));
    await must(admin.from('contacts').update({ name: 'Otro nombre' }).eq('id', b.contact_id).select('id'));
    await must(admin.from('contact_tags').insert({ contact_id: c.contact_id, tag_id: tags[1] }).select('id'));
    const changed = (await changedConversations(db, since, signal))!;
    expect(changed.map(({ id }) => id).sort()).toEqual([a.id, b.id, c.id].sort());
    expect(changed.find(({ id }) => id === b.id)!.contact!.name).toBe('Otro nombre');
    // El pulso solo nombra los chats cuya fila cambió.
    const { data } = await db.rpc('inbox_pulse', { p_since: since });
    expect(data.rows.map(({ id }: { id: string }) => id)).toEqual([a.id]);
    // En reposo no pesa casi nada.
    const { data: rest } = await db.rpc('inbox_pulse', { p_since: new Date(Date.now() + 60_000).toISOString() });
    expect(JSON.stringify(rest).length).toBeLessThan(500);
  });

  it('cuando son demasiados avisa en vez de dar una parte', async () => {
    const db = company.members.agent.client;
    const contacts = await must(admin.from('contacts').insert(Array.from({ length: 200 }, (_, i) => ({
      account_id: company.accountId, user_id: company.ownerId, phone: `51988${String(i).padStart(6, '0')}`,
    }))).select('id'));
    await must(admin.from('conversations').insert(contacts.map(({ id }) => ({
      account_id: company.accountId, user_id: company.ownerId, contact_id: id,
    }))).select('id'));
    expect(await changedConversations(db, '2000-01-01T00:00:00Z', signal)).toBeNull();
    const { data } = await db.rpc('inbox_pulse', { p_since: '2000-01-01T00:00:00Z' });
    expect(data).toMatchObject({ more: true });
    expect(data.rows).toHaveLength(500);
  });
});

it('empresas y etapas para la lista, de una vez', async () => {
  const db = company.members.agent.client;
  expect((await db.rpc('inbox_companies')).data).toEqual(['Acme']);
  const base = { account_id: company.accountId, user_id: company.ownerId };
  const pipeline = await must(admin.from('pipelines').insert({ ...base, name: 'Ventas' }).select('id').single());
  const stages = await must(admin.from('pipeline_stages').insert(['Nuevo', 'Cierre'].map((name, position) => ({
    pipeline_id: pipeline.id, name, position }))).select('id, name, position').order('position'));
  const contact = all[0].contact_id;
  for (const stage of stages) {
    await must(admin.from('deals').insert({ ...base, pipeline_id: pipeline.id, stage_id: stage.id, contact_id: contact, title: 'Pedido' }).select('id'));
  }
  const args = { p_contact_ids: [contact, all[1].contact_id] };
  expect((await db.rpc('contact_stages', args)).data).toEqual({ [contact]: 'Cierre' });
  expect((await other.members.owner.client.rpc('contact_stages', args)).data).toEqual({});
});

it('una llamada que suena para alguien llega a esa persona, y a nadie más (PERF-006)', async () => {
  const { agent, supervisor } = company.members;
  const rest = (await readPulse(agent.client, null))!;
  expect(rest).toMatchObject({ ringing: null, calls: false });
  const call = await must(admin.from('call_sessions').insert({
    account_id: company.accountId, phone_number_id: company.line, conversation_id: all[0].id, contact_id: all[0].contact_id,
    wa_call_id: `call-${Date.now()}`, offer_sdp: 'v=0', status: 'ringing', ring_user_ids: [agent.userId],
    expires_at: new Date(Date.now() + 60_000).toISOString(),
  }).select('id').single());
  expect(await readPulse(agent.client, null)).toMatchObject({ ringing: call.id, calls: true });
  expect(await readPulse(supervisor.client, null)).toMatchObject({ ringing: null, calls: false });
});
