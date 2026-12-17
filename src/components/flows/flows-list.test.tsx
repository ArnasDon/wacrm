// UI-002: si la lista de flujos no carga, la pantalla lo dice y deja
// reintentar; no afirma que no haya flujos.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import messages from '../../../messages/es.json';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('@/hooks/use-can', () => ({ useCan: () => true }));
vi.mock('@/hooks/use-require-role', () => ({ useRequireRole: () => true }));
vi.mock('@/hooks/use-remembered-state', async () => {
  const { useState } = await import('react');
  return { useRememberedState: <T,>(_key: string, initial: T) => [...useState(initial), false] as const };
});

import FlowsPage from '@/app/(dashboard)/flows/page';

const flow = { id: 'f1', name: 'Bienvenida', status: 'draft', trigger_type: 'manual', trigger_config: {}, description: null, execution_count: 0 };
let flowsOk = false;

beforeEach(() => {
  flowsOk = false;
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url === '/api/flows') return flowsOk ? Response.json({ flows: [flow] }) : new Response('boom', { status: 500 });
    return Response.json({ templates: [{ slug: 'faq_bot', name: 'FAQ bot', description: 'Answer common questions', icon: 'HelpCircle', trigger_type: 'keyword', node_count: 4 }] });
  }));
});

const show = () =>
  render(
    <NextIntlClientProvider locale="es" timeZone="UTC" messages={messages}>
      <FlowsPage />
    </NextIntlClientProvider>,
  );

describe('lista de flujos', () => {
  it('un fallo de carga no se presenta como cuenta vacía y se puede reintentar', async () => {
    show();
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudieron cargar los flujos');
    expect(screen.queryByText('Aún no hay flujos')).toBeNull();
    flowsOk = true;
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByText('Bienvenida')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('los botones de cada tarjeta nombran el flujo', async () => {
    flowsOk = true;
    show();
    expect(await screen.findByRole('button', { name: 'Editar Bienvenida' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Eliminar Bienvenida' })).toBeInTheDocument();
  });

  it('las plantillas de inicio salen traducidas', async () => {
    flowsOk = true;
    show();
    fireEvent.click(await screen.findByRole('button', { name: /Nuevo flujo/ }));
    expect(await screen.findByText('Preguntas frecuentes')).toBeInTheDocument();
    await waitFor(() => expect(document.body.textContent).not.toContain('Answer common questions'));
  });
});
