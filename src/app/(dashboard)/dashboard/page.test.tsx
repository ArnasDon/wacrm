import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { fakeDb, renderEs } from '@/components/contacts/testing'

const mocks = vi.hoisted(() => ({ client: null as unknown }))
vi.mock('@/lib/supabase/client', () => ({ createClient: () => mocks.client }))
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => ({ accountId: 'account', accountRole: 'owner', defaultCurrency: 'PEN' }) }))
vi.mock('@/components/auth/require-workspace-permission', () => ({
  RequireWorkspacePermission: ({ children }: { children: React.ReactNode }) => children,
}))

const { default: DashboardPage } = await import('./page')

let down = true
const FIGURES: Record<string, unknown> = {
  dashboard_metrics: {
    open_conversations: 3, new_conversations_today: 0, new_conversations_yesterday: 0, contacts_today: 0, contacts_yesterday: 0,
    messages_today: 0, messages_yesterday: 0,
    open_deals: [{ currency: 'USD', value: 3_126_250, deals: 2500 }, { currency: 'PEN', value: 400, deals: 1 }],
  },
  dashboard_open_deals: [
    { id: 's', name: 'Nuevo', color: '#111111', currency: 'PEN', deals: 1, value: 400 },
    { id: 's', name: 'Nuevo', color: '#111111', currency: 'USD', deals: 2500, value: 3_126_250 },
  ],
  dashboard_response_time: { days: [0, 1, 2, 3, 4, 5, 6].map((dow) => ({ dow, minutes: null, samples: 0 })), this_week: null, last_week: null },
}
beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  mocks.client = fakeDb((call) => {
    if (down) return { data: null, error: { message: 'down' }, count: null }
    if (call.table in FIGURES) return { data: FIGURES[call.table] }
    if (call.table === 'broadcasts') {
      return { data: [{ id: 'b', name: 'Navidad', status: 'sent', total_recipients: 2, created_at: new Date().toISOString() }] }
    }
  }).client
})

it('sin datos no muestra ceros ni «sin cambios», y reintentar los trae (UI-002)', async () => {
  renderEs(<DashboardPage />)
  expect(await screen.findByRole('alert')).toHaveTextContent('No se pudieron cargar todos los datos del panel.')
  await waitFor(() => expect(screen.getAllByText('No se pudo cargar')).toHaveLength(5))
  expect(screen.queryByText(/^\D*0\D*$/)).toBeNull()
  expect(screen.queryByText(/Sin cambios|Aún no hay/)).toBeNull()

  down = false
  fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
  expect(await screen.findByText('Difusión «Navidad»: enviada (2 destinatarios)')).toBeVisible()
  expect(screen.getByText('Conversaciones activas')).toBeVisible()
  expect(screen.queryByRole('alert')).toBeNull()
})

it('cada moneda con su total, la de la empresa primero y sin sumarlas (COV-010)', async () => {
  down = false
  renderEs(<DashboardPage />)
  const card = (await screen.findByText('Valor de negocios abiertos')).closest('div.rounded-xl')!
  expect(card).toHaveTextContent(/PEN\s?400/)
  expect(card).toHaveTextContent(/2501 negocios abiertos · además \$3,126,250/)
  const ring = screen.getByRole('group', { name: 'Moneda' })
  expect(within(ring).getAllByRole('button').map((button) => button.textContent)).toEqual(['PEN', 'USD'])
  expect(screen.getByText('1 negocio')).toBeVisible()
  fireEvent.click(within(ring).getByRole('button', { name: 'USD' }))
  expect(screen.getByText('2500 negocios')).toBeVisible()
  expect(screen.getAllByText('$3.1M').length).toBeGreaterThan(0)
})
