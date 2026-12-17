// La lista de automatizaciones: textos en español, aviso al activar una que
// responde mensajes y señal de activa que se calma sola.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import messages from '../../../messages/es.json';

const nav = vi.hoisted(() => ({ push: vi.fn() }));
const db = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[] }));
vi.mock('next/navigation', () => ({ useRouter: () => nav }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('@/hooks/use-can', () => ({ useCan: () => true }));
vi.mock('@/hooks/use-remembered-state', async () => {
  const { useState } = await import('react');
  return { useRememberedState: <T,>(_key: string, initial: T) => [...useState(initial), false] as const };
});
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    from: () => ({
      select: () => ({ order: () => Promise.resolve({ data: db.rows, error: null }) }),
    }),
  }),
}));

import AutomationsPage from '@/app/(dashboard)/automations/page';

const row = (over: Record<string, unknown>) => ({
  id: 'a1', name: 'Bienvenida', description: null, trigger_type: 'new_message_received',
  is_active: false, execution_count: 3, last_executed_at: null, ...over,
});
const calls: { url: string; method: string }[] = [];

function serve(aiState: string) {
  calls.length = 0;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method ?? 'GET' });
    return Response.json(url.startsWith('/api/ai/status') ? { state: aiState } : {});
  }));
}
const show = () =>
  render(
    <NextIntlClientProvider locale="es" timeZone="UTC" messages={messages}>
      <AutomationsPage />
    </NextIntlClientProvider>,
  );
const patches = () => calls.filter(({ method }) => method === 'PATCH');

beforeEach(() => {
  vi.clearAllMocks();
  db.rows = [row({})];
  serve('active');
});

describe('activar desde la lista', () => {
  it('avisa antes de callar a la IA y no activa hasta confirmar', async () => {
    show();
    fireEvent.click(await screen.findByRole('switch', { name: 'Activar Bienvenida' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Esto detiene la IA en todos los chats');
    expect(patches()).toEqual([]);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Activar de todos modos' }));
    await waitFor(() => expect(patches()).toHaveLength(1));
  });

  it('cancelar deja el interruptor como estaba', async () => {
    show();
    const toggle = await screen.findByRole('switch', { name: 'Activar Bienvenida' });
    fireEvent.click(toggle);
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancelar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(patches()).toEqual([]);
    expect(screen.getByRole('switch', { name: 'Activar Bienvenida' })).not.toBeChecked();
  });

  it.each(['inhibited', 'paused', 'off'])('activa sin avisar si la IA está en «%s»', async (state) => {
    serve(state);
    show();
    fireEvent.click(await screen.findByRole('switch', { name: 'Activar Bienvenida' }));
    await waitFor(() => expect(patches()).toHaveLength(1));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('un disparador que no responde mensajes no consulta a la IA', async () => {
    db.rows = [row({ trigger_type: 'tag_added' })];
    show();
    fireEvent.click(await screen.findByRole('switch', { name: 'Activar Bienvenida' }));
    await waitFor(() => expect(patches()).toHaveLength(1));
    expect(calls.some(({ url }) => url.startsWith('/api/ai/status'))).toBe(false);
  });

  it('desactivar nunca pregunta', async () => {
    db.rows = [row({ is_active: true, trigger_type: 'keyword_match' })];
    show();
    fireEvent.click(await screen.findByRole('switch', { name: 'Desactivar Bienvenida' }));
    await waitFor(() => expect(patches()).toHaveLength(1));
    expect(calls.some(({ url }) => url.startsWith('/api/ai/status'))).toBe(false);
  });
});

describe('textos de cada fila', () => {
  it('el disparador y la última ejecución salen en español', async () => {
    db.rows = [
      row({ id: 'a1', trigger_type: 'new_message_received', last_executed_at: new Date(Date.now() - 3 * 3_600_000).toISOString() }),
      row({ id: 'a2', name: 'Horario', trigger_type: 'time_based', execution_count: 1 }),
    ];
    show();
    await screen.findByText('Bienvenida');
    const text = document.body.textContent ?? '';
    expect(text).toContain('Nuevo mensaje recibido');
    expect(text).toContain('Basado en tiempo (no disponible)');
    expect(text).toContain('última hace alrededor de 3 horas');
    expect(text).toContain('Sin ejecutar todavía');
    expect(text).not.toMatch(/New Message|Time-Based|never|ago\b|just now/);
  });

  it('las plantillas de inicio salen traducidas', async () => {
    show();
    expect(await screen.findByText('Mensaje de bienvenida')).toBeInTheDocument();
    expect(screen.getByText('Fuera de horario')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/Welcome Message|Out of Office|Lead Qualifier/);
  });

  it('el menú de cada fila nombra la automatización y la señal de activa no late sin fin', async () => {
    db.rows = [row({ is_active: true })];
    show();
    expect(await screen.findByRole('button', { name: 'Más acciones de Bienvenida' })).toBeInTheDocument();
    const dot = screen.getByRole('img', { name: 'Activa' });
    expect(dot.querySelector('.animate-ping')).toBeNull();
    expect(dot.querySelector('.motion-ping')).not.toBeNull();
  });
});

describe('quién puede abrir el editor', () => {
  const roleState = vi.hoisted(() => ({ role: 'agent' as string, replace: vi.fn() }));

  it.each([['agent', true], ['viewer', false]])('como %s', async (role, allowed) => {
    vi.resetModules();
    vi.doMock('@/hooks/use-auth', () => ({ useAuth: () => ({ profileLoading: false, accountRole: role }) }));
    vi.doMock('next/navigation', () => ({
      useRouter: () => ({ push: vi.fn(), replace: roleState.replace }),
      useSearchParams: () => new URLSearchParams(),
    }));
    vi.doMock('@/components/automations/automation-builder', () => ({
      AutomationBuilder: () => <p>editor</p>,
      fromServerSteps: () => [],
    }));
    roleState.replace.mockClear();
    const { default: NewAutomationPage } = await import('@/app/(dashboard)/automations/new/page');
    render(
      <NextIntlClientProvider locale="es" timeZone="UTC" messages={messages}>
        <NewAutomationPage />
      </NextIntlClientProvider>,
    );
    expect(Boolean(screen.queryByText('editor'))).toBe(allowed);
    expect(roleState.replace).toHaveBeenCalledTimes(allowed ? 0 : 1);
    if (!allowed) expect(roleState.replace).toHaveBeenCalledWith('/dashboard');
    vi.doUnmock('@/hooks/use-auth');
    vi.doUnmock('next/navigation');
    vi.doUnmock('@/components/automations/automation-builder');
  });
});
