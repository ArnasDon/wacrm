import { afterAll, beforeAll, expect, test } from 'vitest'

import { admin, createChat, createCompany, dropCompany, must, type Company } from '@/test/db/harness'

let company: Company
beforeAll(async () => {
  company = await createCompany('custom-values')
})
afterAll(() => dropCompany(company))

test('un agente guarda encima de un valor que ya existe, como hace la ficha', async () => {
  const { contactId } = await createChat(company)
  const field = await must(
    admin.from('custom_fields')
      .insert({ account_id: company.accountId, user_id: company.ownerId, field_name: 'Talla', field_type: 'text' })
      .select('id').single(),
  )
  const { client } = company.members.agent
  const save = (value: string) =>
    client.from('contact_custom_values').upsert(
      [{ contact_id: contactId, custom_field_id: field.id, value }],
      { onConflict: 'contact_id,custom_field_id' },
    )
  expect((await save('M')).error).toBeNull()
  expect((await save('L')).error).toBeNull()
  const rows = await must(admin.from('contact_custom_values').select('value').eq('contact_id', contactId))
  expect(rows).toEqual([{ value: 'L' }])
})
