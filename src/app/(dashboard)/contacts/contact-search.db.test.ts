import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { admin, createCompany, dropCompany, must, type Company } from '@/test/db/harness';
import { contactSearchFilter, escapeLike } from './contact-search';

const NAMES = ['Ana, S.A. (Lima)', 'Beto "Tito" Díaz', 'Cien % real', 'Dora_x', 'Eva * Sol', 'Fin\\barra', 'Gil'];

let company: Company;
beforeAll(async () => {
  company = await createCompany('search');
  await must(admin.from('contacts').insert(NAMES.map((name, i) => ({
    account_id: company.accountId, user_id: company.ownerId, name, phone: `+5198765430${i}`,
  }))).select('id'));
});
afterAll(() => dropCompany(company));

/** Lo mismo que hace la pantalla, con la sesión real de un agente. */
async function search(term: string) {
  const rows = await must(company.members.agent.client.from('contacts').select('name').or(contactSearchFilter(term)).order('name'));
  return rows.map((row) => row.name);
}

describe('buscar contactos trata lo escrito como texto (SEC-007)', () => {
  it.each([
    ['Ana, S.A. (Lima)', ['Ana, S.A. (Lima)']],
    [',', ['Ana, S.A. (Lima)']],
    ['(', ['Ana, S.A. (Lima)']],
    ['"Tito"', ['Beto "Tito" Díaz']],
    ['%', ['Cien % real']],
    ['_', ['Dora_x']],
    ['\\', ['Fin\\barra']],
    ['a * s', ['Eva * Sol']],
    ['+51987654306', ['Gil']],
    ['gil', ['Gil']],
    ['zzz),id.not.is.null', []],
    ['x%,phone.ilike.%', []],
  ])('«%s»', async (term, expected) => {
    expect(await search(term)).toEqual(expected);
  });

  it('el filtro por etiquetas busca igual', async () => {
    const tag = await must(admin.from('tags').insert({ account_id: company.accountId, user_id: company.ownerId, name: 'T', color: '#111111' }).select('id').single());
    const contacts = await must(admin.from('contacts').select('id').eq('account_id', company.accountId));
    await must(admin.from('contact_tags').insert(contacts.map(({ id }) => ({ contact_id: id, tag_id: tag.id }))).select('id'));
    const rows = await must(company.members.agent.client.rpc('filter_contacts_by_tags', {
      p_tag_ids: [tag.id], p_search: escapeLike('%'), p_limit: 25, p_offset: 0, p_source: null,
    }));
    expect((rows as { contact: { name: string } }[]).map((row) => row.contact.name)).toEqual(['Cien % real']);
  });
});
