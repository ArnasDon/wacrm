import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';

import { generateApiKey } from '@/lib/api-keys/keys';
import {
  admin,
  createChat,
  createCompany,
  dropCompany,
  must,
  provider,
  type Company,
} from '@/test/db/harness';

import { PATCH } from './[id]/route';
import { POST } from './route';

let company: Company;
let key: string;

beforeAll(async () => {
  company = await createCompany('tags');
  const generated = generateApiKey();
  key = generated.plaintext;
  await must(
    admin
      .from('api_keys')
      .insert({
        account_id: company.accountId,
        created_by: company.ownerId,
        name: 'pruebas',
        key_prefix: generated.prefix,
        key_hash: generated.hash,
        scopes: ['contacts:read', 'contacts:write'],
      })
      .select()
  );
  await must(
    admin
      .from('tags')
      .insert(
        ['moroso', 'baja', 'vip'].map((name) => ({
          account_id: company.accountId,
          user_id: company.ownerId,
          name,
        }))
      )
      .select()
  );
  // Una automatización por la etiqueta que nadie pide.
  const other = await must(
    admin
      .from('tags')
      .select('id')
      .eq('account_id', company.accountId)
      .eq('name', 'moroso')
      .single()
  );
  const automation = await must(
    admin
      .from('automations')
      .insert({
        account_id: company.accountId,
        user_id: company.ownerId,
        name: 'aviso',
        trigger_type: 'tag_added',
        trigger_config: { tag_id: other.id },
        is_active: true,
      })
      .select('id')
      .single()
  );
  await must(
    admin
      .from('automation_steps')
      .insert({
        automation_id: automation.id,
        step_type: 'send_message',
        step_config: { text: 'Aviso de la etiqueta moroso' },
        position: 0,
      })
      .select()
  );
});
afterAll(() => dropCompany(company));
beforeEach(() => provider.reset());

const request = (method: string, body: unknown) =>
  new Request('http://localhost/api/v1/contacts', {
    method,
    headers: { authorization: `Bearer ${key}` },
    body: JSON.stringify(body),
  });

const post = async (body: unknown) => {
  const res = await POST(request('POST', body));
  return { status: res.status, contact: (await res.json()).data };
};
const patch = async (id: string, body: unknown) => {
  const res = await PATCH(request('PATCH', body), {
    params: Promise.resolve({ id }),
  });
  return { status: res.status, contact: (await res.json()).data };
};
const names = (contact: { tags: { name: string }[] }) =>
  contact.tags.map((tag) => tag.name).sort();

test('PATCH con una etiqueta deja exactamente esa y no avisa por otras', async () => {
  const { contactId, phone } = await createChat(company);

  const res = await patch(contactId, { tags: ['vip'] });

  expect(res.status).toBe(200);
  expect(names(res.contact)).toEqual(['vip']);
  expect(provider.sentTo(phone)).toEqual([]);
});

test('PATCH sustituye las etiquetas, sin distinguir mayúsculas, y [] las vacía', async () => {
  const { contactId } = await createChat(company);
  await patch(contactId, { tags: ['baja'] });

  expect(names((await patch(contactId, { tags: [' VIP '] })).contact)).toEqual([
    'vip',
  ]);
  expect(names((await patch(contactId, { name: 'Ana' })).contact)).toEqual([
    'vip',
  ]);
  expect(names((await patch(contactId, { tags: [] })).contact)).toEqual([]);
});

test('POST sobre un contacto existente añade y conserva las que tenía', async () => {
  const { contactId, phone } = await createChat(company);
  await patch(contactId, { tags: ['baja'] });

  const res = await post({ phone, tags: ['vip'] });

  expect(res.status).toBe(200);
  expect(res.contact.id).toBe(contactId);
  expect(names(res.contact)).toEqual(['baja', 'vip']);
  expect(names((await post({ phone, tags: [] })).contact)).toEqual([
    'baja',
    'vip',
  ]);
});

test('POST de un contacto nuevo le pone solo las pedidas y crea las que faltan', async () => {
  const res = await post({ phone: '51955500011', tags: ['vip', 'nueva'] });

  expect(res.status).toBe(201);
  expect(names(res.contact)).toEqual(['nueva', 'vip']);
});

test('dos altas a la vez con la misma etiqueta nueva dejan una por contacto', async () => {
  const results = await Promise.all([
    post({ phone: '51955500021', tags: ['Simultánea'] }),
    post({ phone: '51955500022', tags: ['simultánea'] }),
  ]);

  expect(results.map((r) => r.status)).toEqual([201, 201]);
  for (const { contact } of results) expect(contact.tags).toHaveLength(1);
});
