// El editor de flujos con los textos reales: «Activar» no publica si el
// guardado falla, el bucle sin espera impide activar, salir y eliminar piden
// confirmación y los errores son los nuestros.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { useEffect } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import messages from '../../../messages/es.json';
import type { FlowNodeRow, FlowRow } from '@/lib/flows/types';

const nav = vi.hoisted(() => ({ push: vi.fn() }));
const toasts = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => nav }));
vi.mock('sonner', () => ({ toast: toasts }));

import { FlowEditorProvider, useFlowEditor, type FlowEditorContextValue } from './flow-editor-state';
import { EditorHeader } from './header';
import { ValidationPanel } from './validation-panel';

const seen = { editor: null as unknown as FlowEditorContextValue };
/** Hands the editor's current value to the test once it has rendered. */
function Probe() {
  const current = useFlowEditor();
  useEffect(() => {
    seen.editor = current;
  });
  return null;
}

const flow = {
  id: 'f1', account_id: 'a', user_id: 'u', name: 'Bienvenida', description: null, status: 'draft',
  trigger_type: 'manual', trigger_config: {}, entry_node_id: 'start', fallback_policy: {},
  execution_count: 4, last_executed_at: null, created_at: '', updated_at: '',
} as unknown as FlowRow;
const row = (node_key: string, node_type: string, config: Record<string, unknown>): FlowNodeRow =>
  ({ id: node_key, flow_id: 'f1', node_key, node_type, config, position_x: 1, position_y: 1 }) as unknown as FlowNodeRow;

const valid = [
  row('start', 'start', { next_node_key: 'hello' }),
  row('hello', 'send_message', { text: 'Hola', next_node_key: 'bye' }),
  row('bye', 'end', {}),
];
const looping = [
  row('start', 'start', { next_node_key: 'a' }),
  row('a', 'send_message', { text: 'Hola', next_node_key: 'b' }),
  row('b', 'send_message', { text: 'Otra vez', next_node_key: 'a' }),
];

type Reply = { status?: number; body?: unknown };
const calls: { url: string; method: string }[] = [];
function serve(routes: Record<string, Reply>) {
  calls.length = 0;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method ?? 'GET' });
    const key = `${init?.method ?? 'GET'} ${url}`;
    const reply = routes[key] ?? {};
    return Response.json(reply.body ?? {}, { status: reply.status ?? 200 });
  }));
}

function open(nodes: FlowNodeRow[], ui = <Probe />) {
  return render(
    <NextIntlClientProvider locale="es" timeZone="UTC" messages={messages}>
      <FlowEditorProvider initialFlow={flow} initialNodes={nodes}>
        {ui}
      </FlowEditorProvider>
    </NextIntlClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  serve({});
});

describe('activar tras un guardado fallido', () => {
  it('si el guardado falla, no se pide la activación y se dice', async () => {
    serve({ 'PUT /api/flows/f1': { status: 503, body: { error: 'upstream timeout' } } });
    open(valid);
    await act(() => seen.editor.setStatus('active'));

    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual(['PUT /api/flows/f1']);
    expect(toasts.success).not.toHaveBeenCalled();
    expect(toasts.error).toHaveBeenCalledWith('No se pudo guardar el flujo. Sigue vigente la versión anterior y tus cambios siguen aquí: inténtalo de nuevo.');
    expect(seen.editor.state.status).toBe('draft');
  });

  it('si el guardado va bien, guarda y luego activa', async () => {
    open(valid);
    await act(() => seen.editor.setStatus('active'));
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual(['PUT /api/flows/f1', 'POST /api/flows/f1/activate']);
    expect(seen.editor.state.status).toBe('active');
    expect(toasts.success).toHaveBeenCalledWith('Flujo activado.');
  });

  it('si falla la red al guardar, tampoco activa', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    open(valid);
    await act(() => seen.editor.setStatus('active'));
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(toasts.error).toHaveBeenCalledWith(expect.stringContaining('No se pudo guardar el flujo'));
  });

  it.each([[500, 'No se pudo cambiar el estado del flujo.'], [403, 'Tu rol no permite hacer esto.'], [404, 'Este flujo ya no existe.']])(
    'si la activación responde %i, dice su frase y no la del servidor',
    async (status, text) => {
      serve({ 'POST /api/flows/f1/activate': { status, body: { error: 'duplicate key value violates unique constraint "flows_pkey"' } } });
      open(valid);
      await act(() => seen.editor.setStatus('active'));
      expect(toasts.error).toHaveBeenCalledWith(text);
      expect(JSON.stringify(toasts.error.mock.calls)).not.toMatch(/duplicate key|violates/);
      expect(seen.editor.state.status).toBe('draft');
    },
  );

  it('guardar a secas devuelve si funcionó', async () => {
    open(valid);
    let ok: boolean | undefined;
    await act(async () => { ok = await seen.editor.save(); });
    expect(ok).toBe(true);
    serve({ 'PUT /api/flows/f1': { status: 500 } });
    await act(async () => { ok = await seen.editor.save(); });
    expect(ok).toBe(false);
  });
});

describe('bucle sin espera', () => {
  it('es un error del editor, con el recorrido, y impide activar', async () => {
    open(looping, <><Probe /><ValidationPanel /></>);
    expect(seen.editor.canActivate).toBe(false);
    expect(screen.getByText(/forman un bucle que no espera respuesta del cliente/)).toHaveTextContent('a → b');
    await act(() => seen.editor.setStatus('active'));
    expect(fetch).not.toHaveBeenCalled();
    expect(toasts.error).toHaveBeenCalledWith('Corrige los problemas de abajo antes de activar.');
  });

  it('un menú que vuelve a sí mismo deja activar', () => {
    open([
      row('start', 'start', { next_node_key: 'm' }),
      row('m', 'send_buttons', { text: 'Elige', buttons: [{ reply_id: 'a', title: 'Otra vez', next_node_key: 'm' }, { reply_id: 'b', title: 'Salir', next_node_key: 'bye' }] }),
      row('bye', 'end', {}),
    ]);
    expect(seen.editor.canActivate).toBe(true);
  });

  it('el panel nunca enseña el texto en inglés del validador', () => {
    open([row('start', 'start', { next_node_key: '' }), row('m', 'send_message', { text: '', next_node_key: '' })], <><Probe /><ValidationPanel /></>);
    const text = document.body.textContent ?? '';
    expect(text).not.toMatch(/must point to|needs a text|Send-message|Start node/);
    expect(text).toContain('Este nodo debe apuntar a un siguiente nodo.');
    expect(text).toContain('Este nodo necesita un texto.');
  });
});

describe('cabecera del editor', () => {
  const header = <><Probe /><EditorHeader /></>;

  it('sale sin preguntar si no hay cambios', () => {
    open(valid, header);
    fireEvent.click(screen.getByRole('button', { name: 'Volver a Flujos' }));
    expect(nav.push).toHaveBeenCalledWith('/flows');
  });

  it('con cambios pregunta, y se puede seguir editando', () => {
    open(valid, header);
    fireEvent.change(screen.getByLabelText('Nombre del flujo'), { target: { value: 'Otro' } });
    expect(screen.getByText('Editado')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Volver a Flujos' }));
    expect(nav.push).not.toHaveBeenCalled();
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('¿Salir sin guardar?');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Seguir editando' }));
    expect(nav.push).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Volver a Flujos' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Salir sin guardar' }));
    expect(nav.push).toHaveBeenCalledWith('/flows');
  });

  it('lo escrito mientras guarda sigue sin guardar, y al salir pregunta', async () => {
    let answer!: (response: Response) => void;
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((done) => { answer = done; })));
    open(valid, header);
    const name = screen.getByLabelText('Nombre del flujo');
    fireEvent.change(name, { target: { value: 'F uno' } });
    let saving!: Promise<boolean>;
    act(() => { saving = seen.editor.save(); });
    fireEvent.change(name, { target: { value: 'F dos' } });
    await act(async () => { answer(Response.json({})); await saving; });
    expect(vi.mocked(fetch).mock.calls[0][1]!.body).toContain('F uno');
    expect(seen.editor.dirty).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Volver a Flujos' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('¿Salir sin guardar?');
    expect(nav.push).not.toHaveBeenCalled();
  });

  it('eliminar pide confirmación en la pantalla y luego lo hace', async () => {
    const confirm = vi.spyOn(window, 'confirm');
    open(valid, header);
    fireEvent.click(screen.getByRole('button', { name: 'Eliminar' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('¿Eliminar «Bienvenida»?');
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Eliminar' }));
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith('/flows'));
    expect(calls.filter((c) => c.method === 'DELETE')).toHaveLength(1);
    expect(confirm).not.toHaveBeenCalled();
  });

  it('todo sale en español', () => {
    open(valid, header);
    const text = document.body.textContent ?? '';
    for (const word of ['Ejecuciones', 'Eliminar', 'Activar', 'Guardar', 'Borrador']) expect(text).toContain(word);
    expect(text).not.toMatch(/\bRuns\b|\bDelete\b|\bActivate\b|\bSave\b|\bDraft\b/);
    expect(screen.getByLabelText('Descripción del flujo')).toBeInTheDocument();
  });
});

describe('nodos nuevos', () => {
  it('un menú nuevo nace con textos en español para el cliente', () => {
    open(valid);
    act(() => { seen.editor.addNode('send_buttons'); });
    const created = seen.editor.state.nodes.find((n) => n.node_type === 'send_buttons')!;
    expect((created.config.buttons as { title: string }[])[0].title).toBe('Sí');
    act(() => { seen.editor.addNode('send_list'); });
    const list = seen.editor.state.nodes.find((n) => n.node_type === 'send_list')!;
    expect(list.config.button_label).toBe('Ver opciones');
  });
});
