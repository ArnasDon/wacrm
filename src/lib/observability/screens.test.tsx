import { act, fireEvent, render as renderBare, screen } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import { Component, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import messages from '../../../messages/es.json'
import ErrorScreen from '@/app/(dashboard)/error'
import GlobalError from '@/app/global-error'
import { useClientErrorReports } from './client-errors'
import { OwnerNotices } from './owner-notices'

let role = 'owner'
let pathname = '/inbox'
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => ({ accountRole: role }) }))
vi.mock('next/navigation', () => ({ usePathname: () => pathname }))

const request = vi.fn()
const reports = () => request.mock.calls.filter(([url]) => url === '/api/health/client-error')
  .map(([, init]) => JSON.parse(init.body))
const render = (ui: ReactNode) =>
  renderBare(<NextIntlClientProvider locale="es" timeZone="UTC" messages={messages}>{ui}</NextIntlClientProvider>)

beforeEach(() => {
  role = 'owner'
  pathname = '/inbox'
  request.mockReset().mockResolvedValue({ ok: true, json: async () => ({ notices: [] }) })
  vi.stubGlobal('fetch', request)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

/** The boundary Next puts around a screen. */
class Boundary extends Component<{ children: ReactNode }, { error: unknown }> {
  state = { error: null as unknown }
  static getDerivedStateFromError = (error: unknown) => ({ error })
  render = () => this.state.error
    ? <ErrorScreen error={this.state.error} retry={() => this.setState({ error: null })} />
    : this.props.children
}

describe('una pantalla que falla (OBS-005)', () => {
  it('ofrece reintentar, vuelve al conseguirlo y lo comunica', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    let broken = true
    const Inbox = () => {
      if (broken) throw new Error('bandeja rota')
      return <p>Bandeja</p>
    }
    render(<Boundary><Inbox /></Boundary>)
    expect(screen.getByRole('alert')).toHaveTextContent('Esta pantalla no se pudo mostrar')
    expect(reports()).toEqual([expect.objectContaining({ kind: 'screen', message: 'bandeja rota' })])

    broken = false
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    expect(screen.getByText('Bandeja')).toBeInTheDocument()
  })

  it('la de toda la aplicación no necesita los textos del servidor', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    renderBare(<GlobalError error={new Error('raíz')} retry={() => {}} />)
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })

  it('comunica lo que ningún componente recogió, una vez', () => {
    const Shell = () => { useClientErrorReports(); return null }
    render(<Shell />)
    for (let i = 0; i < 3; i++) window.dispatchEvent(new ErrorEvent('error', { error: new TypeError('suelto') }))
    expect(reports()).toEqual([expect.objectContaining({ kind: 'script', name: 'TypeError', message: 'suelto' })])
  })
})

describe('avisos al propietario', () => {
  const show = async (notices: object[]) => {
    vi.useFakeTimers()
    request.mockResolvedValue({ ok: true, json: async () => ({ notices }) })
    const view = render(<OwnerNotices />)
    await act(() => vi.advanceTimersByTimeAsync(3_000))
    return view
  }

  it('dice que el puente sigue abierto y se puede ocultar', async () => {
    await show([{ code: 'compat_bridge_open' }])
    expect(screen.getByRole('status')).toHaveTextContent('wacrm-next-4-compat-close.sql')
    fireEvent.click(screen.getByRole('button', { name: 'Ocultar aviso' }))
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('el de anuncios solo sale en Campañas', async () => {
    const { unmount } = await show([{ code: 'ads_sync_stale' }])
    expect(screen.queryByRole('status')).toBeNull()
    unmount()
    pathname = '/campaigns'
    await show([{ code: 'ads_sync_stale' }])
    expect(screen.getByRole('status')).toHaveTextContent('48 horas')
  })

  it('a los demás roles no les pregunta nada', async () => {
    role = 'admin'
    await show([{ code: 'compat_bridge_open' }])
    expect(request).not.toHaveBeenCalled()
  })
})
