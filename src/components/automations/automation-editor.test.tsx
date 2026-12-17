// El editor de automatizaciones, con los textos reales: aviso al salir, errores
// por paso y en español, aviso de que la IA se detiene y foco que no se pierde.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import messages from '../../../messages/es.json';

const nav = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
const toasts = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));

vi.mock('next/navigation', () => ({ useRouter: () => nav }));
vi.mock('sonner', () => ({ toast: toasts }));
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    from: () => {
      const query = {
        select: () => query,
        eq: () => query,
        order: () => query,
        then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(resolve),
      };
      return query;
    },
  }),
}));

import type { AutomationTriggerType } from '@/types';
import { AutomationBuilder, type BuilderInitial, type BuilderStep } from './automation-builder';

type Reply = { status?: number; body?: unknown };
const calls = vi.hoisted(() => ({ list: [] as { url: string; method: string }[] }));

function serve(routes: Record<string, Reply | ((method: string) => Reply)>) {
  calls.list = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    calls.list.push({ url, method });
    const route = Object.entries(routes).find(([key]) => url.startsWith(key))?.[1];
    const reply = typeof route === 'function' ? route(method) : route;
    return Response.json(reply?.body ?? {}, { status: reply?.status ?? 200 });
  }));
}
const saves = () => calls.list.filter(({ method }) => method === 'PATCH' || method === 'POST');

const message = (text: string): BuilderStep => ({ cid: 'm1', step_type: 'send_message', step_config: { text } });

function open(over: Partial<BuilderInitial> = {}) {
  const initial: BuilderInitial = {
    id: 'a1',
    name: 'Bienvenida',
    description: '',
    trigger_type: 'tag_added' as AutomationTriggerType,
    trigger_config: { tag_id: 'vip' },
    is_active: false,
    steps: [message('Hola')],
    ...over,
  };
  return render(
    <NextIntlClientProvider locale="es" timeZone="UTC" messages={messages}>
      <div data-testid="shell"><nav><button type="button">Bandeja</button></nav></div>
      <AutomationBuilder initial={initial} />
    </NextIntlClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  serve({ '/api/account/members': { body: { members: [] } }, '/api/automations': { body: { automation: { id: 'a1' } } } });
});

describe('salir con cambios', () => {
  it('pregunta si hay algo sin guardar y deja seguir editando', () => {
    open();
    fireEvent.change(screen.getByLabelText('Nombre de la automatización'), { target: { value: 'Otra' } });
    fireEvent.click(screen.getByRole('button', { name: 'Volver a automatizaciones' }));

    expect(nav.push).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toHaveTextContent('¿Salir sin guardar?');
    fireEvent.click(screen.getByRole('button', { name: 'Seguir editando' }));
    expect(nav.push).not.toHaveBeenCalled();
  });

  it('sale si la persona lo confirma', () => {
    open();
    fireEvent.change(screen.getByLabelText('Nombre de la automatización'), { target: { value: 'Otra' } });
    fireEvent.click(screen.getByRole('button', { name: 'Volver a automatizaciones' }));
    fireEvent.click(screen.getByRole('button', { name: 'Salir sin guardar' }));
    expect(nav.push).toHaveBeenCalledWith('/automations');
  });

  it('sale sin preguntar si no cambió nada, y deja de preguntar tras guardar', async () => {
    const { unmount } = open();
    fireEvent.click(screen.getByRole('button', { name: 'Volver a automatizaciones' }));
    expect(nav.push).toHaveBeenCalledWith('/automations');
    unmount();

    nav.push.mockClear();
    open();
    fireEvent.change(screen.getByLabelText('Nombre de la automatización'), { target: { value: 'Otra' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    await waitFor(() => expect(toasts.success).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: 'Volver a automatizaciones' }));
    expect(nav.push).toHaveBeenCalledWith('/automations');
  });

  it('el valor que el editor rellena solo no cuenta como cambio', () => {
    open({ trigger_type: 'keyword_match', trigger_config: { keywords: ['hola'] }, steps: [] });
    fireEvent.click(screen.getByRole('button', { name: 'Volver a automatizaciones' }));
    expect(nav.push).toHaveBeenCalledWith('/automations');
  });
});

describe('errores al activar', () => {
  it('nombra el paso en español, lo abre y lo enfoca, sin pedir nada al servidor', async () => {
    open({ steps: [message('')] });
    fireEvent.click(screen.getByRole('switch', { name: 'Activa' }));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar y activar' }));

    const alert = await screen.findByRole('region', { name: /por corregir/ });
    expect(alert).toHaveTextContent('Hay 1 punto por corregir');
    expect(alert).toHaveTextContent('Paso 1 (Enviar mensaje)');
    expect(alert).toHaveTextContent('Escribe el texto del mensaje.');
    expect(document.body.textContent).not.toMatch(/message text is required|steps\[0\]/);
    expect(saves()).toEqual([]);

    const toggle = document.getElementById('step-toggle-m1')!;
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await waitFor(() => expect(toggle).toHaveFocus());
    expect(screen.getByLabelText('Texto del mensaje')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('Texto del mensaje')).toHaveAccessibleDescription('Escribe el texto del mensaje.');

    // Al corregirlo, el aviso de ese campo desaparece.
    fireEvent.change(screen.getByLabelText('Texto del mensaje'), { target: { value: 'Hola' } });
    expect(screen.getByLabelText('Texto del mensaje')).not.toHaveAttribute('aria-invalid');
  });

  it('también por el disparador', async () => {
    open({ trigger_type: 'keyword_match', trigger_config: { keywords: [], match_type: 'contains' } });
    fireEvent.click(screen.getByRole('switch', { name: 'Activa' }));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar y activar' }));
    const alert = await screen.findByRole('region', { name: /por corregir/ });
    expect(alert).toHaveTextContent('Disparador: Escribe al menos una palabra clave.');
    await waitFor(() => expect(screen.getByRole('button', { name: /Coincidencia de palabra clave/ })).toHaveFocus());
  });

  it('traduce lo que responde el servidor por la ruta del problema', async () => {
    serve({
      '/api/account/members': { body: { members: [] } },
      '/api/automations/a1': {
        status: 400,
        body: { error: 'Cannot keep automation active', issues: [{ path: 'steps[0].yes.steps[1].url', code: 'webhookUrlInvalid', message: 'webhook URL is not a valid URL' }] },
      },
    });
    const hook: BuilderStep = { cid: 'h1', step_type: 'send_webhook', step_config: { url: 'https://ok.example' } };
    const cond: BuilderStep = {
      cid: 'c1', step_type: 'condition', step_config: { subject: 'tag_presence', operand: 'vip' },
      branches: { yes: [message('Hola'), hook], no: [] },
    };
    open({ is_active: false, steps: [cond] });
    fireEvent.click(screen.getByRole('switch', { name: 'Activa' }));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar y activar' }));

    const alert = await screen.findByRole('region', { name: /por corregir/ });
    expect(alert).toHaveTextContent('La URL no es válida.');
    expect(alert).toHaveTextContent('Paso 1, rama Sí');
    expect(document.body.textContent).not.toMatch(/webhook URL is not|steps\[0\]/);
  });

  it.each([[500, 'No se pudo guardar. Sigue vigente la versión anterior y tus cambios siguen aquí: inténtalo de nuevo.'], [403, 'Tu rol no permite guardar automatizaciones.'], [404, 'Esta automatización ya no existe.']])(
    'con un %i dice su propia frase, nunca la del servidor',
    async (status, text) => {
      serve({
        '/api/account/members': { body: { members: [] } },
        '/api/automations/a1': { status, body: { error: 'new row violates row-level security policy for table "automations"' } },
      });
      open();
      fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
      await waitFor(() => expect(toasts.error).toHaveBeenCalledWith(text));
      expect(JSON.stringify(toasts.error.mock.calls)).not.toMatch(/row-level|violates/);
    },
  );
});

describe('IA en todos los chats', () => {
  const answering = { new_message_received: {}, keyword_match: { keywords: ['hola'], match_type: 'contains' } } as const;

  it.each(Object.entries(answering))('con «%s» avisa si la IA responde y espera la confirmación', async (type, config) => {
    serve({
      '/api/ai/status': { body: { state: 'active', reason: null, source: null } },
      '/api/account/members': { body: { members: [] } },
      '/api/automations/a1': {},
    });
    open({ trigger_type: type as AutomationTriggerType, trigger_config: config });
    fireEvent.click(screen.getByRole('switch', { name: 'Activa' }));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar y activar' }));

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Esto detiene la IA en todos los chats');
    expect(saves()).toEqual([]);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Activar de todos modos' }));
    await waitFor(() => expect(saves()).toHaveLength(1));
  });

  it('cancelar no activa nada', async () => {
    serve({ '/api/ai/status': { body: { state: 'active' } }, '/api/account/members': { body: { members: [] } }, '/api/automations/a1': {} });
    open({ trigger_type: 'new_message_received', trigger_config: {} });
    fireEvent.click(screen.getByRole('switch', { name: 'Activa' }));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar y activar' }));
    fireEvent.click(await within(await screen.findByRole('dialog')).findByRole('button', { name: 'Cancelar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(saves()).toEqual([]);
  });

  it.each(['inhibited', 'paused', 'off'])('no avisa si la IA ya está en «%s»', async (state) => {
    serve({ '/api/ai/status': { body: { state } }, '/api/account/members': { body: { members: [] } }, '/api/automations/a1': {} });
    open({ trigger_type: 'new_message_received', trigger_config: {} });
    fireEvent.click(screen.getByRole('switch', { name: 'Activa' }));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar y activar' }));
    await waitFor(() => expect(saves()).toHaveLength(1));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('un disparador que no responde mensajes no consulta ni avisa', async () => {
    open();
    fireEvent.click(screen.getByRole('switch', { name: 'Activa' }));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar y activar' }));
    await waitFor(() => expect(saves()).toHaveLength(1));
    expect(calls.list.some(({ url }) => url.startsWith('/api/ai/status'))).toBe(false);
  });

  it('si no se puede saber, no bloquea', async () => {
    serve({ '/api/ai/status': { status: 403 }, '/api/account/members': { body: { members: [] } }, '/api/automations/a1': {} });
    open({ trigger_type: 'new_message_received', trigger_config: {} });
    fireEvent.click(screen.getByRole('switch', { name: 'Activa' }));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar y activar' }));
    await waitFor(() => expect(saves()).toHaveLength(1));
  });

  it('una que ya estaba activa no vuelve a preguntar al guardar otro cambio', async () => {
    serve({ '/api/ai/status': { body: { state: 'active' } }, '/api/account/members': { body: { members: [] } }, '/api/automations/a1': {} });
    open({ is_active: true, trigger_type: 'new_message_received', trigger_config: {} });
    fireEvent.change(screen.getByLabelText('Nombre de la automatización'), { target: { value: 'Otra' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    await waitFor(() => expect(saves()).toHaveLength(1));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('teclado', () => {
  it('deja lo de detrás fuera del orden de foco mientras el editor está abierto', () => {
    const { unmount } = open();
    expect(screen.getByTestId('shell')).toHaveAttribute('inert');
    expect(screen.getByRole('button', { name: 'Bandeja' }).closest('[inert]')).not.toBeNull();
    unmount();
    expect(screen.queryByTestId('shell')).toBeNull();
  });

  it('lo devuelve al cerrar', () => {
    const outside = document.createElement('div');
    document.body.append(outside);
    const { unmount } = open();
    expect(outside).toHaveAttribute('inert');
    unmount();
    expect(outside).not.toHaveAttribute('inert');
    outside.remove();
  });

  it('si algo le quita el inert, se lo vuelve a poner', async () => {
    open();
    const shell = screen.getByTestId('shell');
    shell.removeAttribute('inert');
    await waitFor(() => expect(shell).toHaveAttribute('inert'));
  });

  it('la primera parada es volver y hay un único h1', () => {
    open();
    const focusable = Array.from(document.querySelectorAll<HTMLElement>('button, input, select'))
      .filter((el) => !el.closest('[inert]'));
    expect(focusable[0]).toHaveAccessibleName('Volver a automatizaciones');
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

  it('el disparador y los pasos dicen si están abiertos', () => {
    open();
    const trigger = screen.getByRole('button', { name: /Disparador/ });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    const step = screen.getByRole('button', { name: /Enviar mensaje/ });
    expect(step).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(step);
    expect(step).toHaveAttribute('aria-expanded', 'true');
  });

  it('cada campo del paso tiene su etiqueta y los botones, un nombre con el paso', () => {
    open({ steps: [message('Hola'), { cid: 'w1', step_type: 'wait', step_config: { amount: 1, unit: 'hours' } }] });
    fireEvent.click(screen.getByRole('button', { name: /Enviar mensaje/ }));
    expect(screen.getByLabelText('Texto del mensaje')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Bajar el paso 1: Enviar mensaje' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Eliminar paso' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Agregar un paso después del paso 2' })).toBeInTheDocument();
  });

  it('el botón de guardar dice lo que hace', () => {
    open({ id: undefined });
    expect(screen.getByRole('button', { name: 'Guardar borrador' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('switch', { name: 'Activa' }));
    expect(screen.getByRole('button', { name: 'Guardar y activar' })).toBeInTheDocument();
  });
});

describe('sin texto interno', () => {
  it('ningún paso muestra una clave ni inglés fijo', () => {
    open({ steps: [message(''), { cid: 'w1', step_type: 'wait', step_config: { amount: 2, unit: 'hours' } }, { cid: 'c1', step_type: 'condition', step_config: { subject: 'tag_presence', operand: '' }, branches: { yes: [], no: [] } }] });
    const text = document.body.textContent ?? '';
    expect(text).not.toMatch(/Automations\.|no text yet|Condition|Action\b|Wait\b|when /);
    expect(text).toContain('Acción');
    expect(text).toContain('Espera');
    expect(text).toContain('2 horas');
    expect(text).toContain('Cuando: presencia de etiqueta');
    act(() => {});
  });
});
