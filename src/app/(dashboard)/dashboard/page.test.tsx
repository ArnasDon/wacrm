import { fireEvent, screen, waitFor } from '@testing-library/react'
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
beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  mocks.client = fakeDb((call) => {
    if (down) return { data: null, error: { message: 'down' }, count: null }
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
