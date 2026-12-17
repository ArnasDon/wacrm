// Escribir desde la ficha a un contacto sin chat (QUAL-003).
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest'

import { admin, createCompany, dropCompany, must, provider, type Company } from '@/test/db/harness'

const session = vi.hoisted(() => ({ client: null as unknown }))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => session.client }))

import { POST } from './route'

let company: Company
beforeAll(async () => {
  company = await createCompany('send')
  session.client = company.members.agent.client
})
afterAll(() => dropCompany(company))
beforeEach(() => provider.reset())

test('varios envíos simultáneos a un contacto nuevo terminan en un solo chat', async () => {
  const contact = await must(
    admin
      .from('contacts')
      .insert({ account_id: company.accountId, user_id: company.ownerId, phone: '51961110001', name: 'Cliente' })
      .select('id')
      .single(),
  )
  const send = (text: string) =>
    POST(
      new Request('http://localhost/api/whatsapp/send', {
        method: 'POST',
        body: JSON.stringify({ contact_id: contact.id, message_type: 'text', content_text: text }),
      }),
    )

  const responses = await Promise.all(['uno', 'dos', 'tres', 'cuatro'].map(send))

  expect(responses.map((response) => response.status)).toEqual([200, 200, 200, 200])
  const chats = await must(
    admin.from('conversations').select('messages(content_text)').eq('contact_id', contact.id),
  )
  expect(chats).toHaveLength(1)
  expect(chats[0].messages.map((m) => m.content_text).sort()).toEqual(['cuatro', 'dos', 'tres', 'uno'])
})
