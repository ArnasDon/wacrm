// El lienzo de flujos con teclado: Enter abre el nodo, los nodos enfocados se
// ven, los textos de apoyo salen en español y «Ordenar» mueve los nodos.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { useEffect } from 'react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import messages from '../../../messages/es.json';
import type { FlowNodeRow, FlowRow } from '@/lib/flows/types';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { FlowCanvas, nodeHeight } from './flow-canvas';
import { FlowEditorProvider, useFlowEditor, type FlowEditorContextValue } from './flow-editor-state';

const seen = { editor: null as unknown as FlowEditorContextValue };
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
  execution_count: 0, last_executed_at: null, created_at: '', updated_at: '',
} as unknown as FlowRow;
const row = (node_key: string, node_type: string, config: Record<string, unknown>, x: number): FlowNodeRow =>
  ({ id: node_key, flow_id: 'f1', node_key, node_type, config, position_x: x, position_y: x }) as unknown as FlowNodeRow;
const nodes = [
  row('start', 'start', { next_node_key: 'hello' }, 10),
  row('hello', 'send_message', { text: 'Hola', next_node_key: 'bye' }, 50),
  row('bye', 'end', {}, 90),
];

beforeAll(() => {
  // React Flow mide con estas dos APIs, que jsdom no trae.
  class Observer {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal('ResizeObserver', Observer);
  vi.stubGlobal('DOMMatrixReadOnly', class { m22 = 1; constructor() {} });
});

beforeEach(() => vi.clearAllMocks());

function open() {
  return render(
    <NextIntlClientProvider locale="es" timeZone="UTC" messages={messages}>
      <FlowEditorProvider initialFlow={flow} initialNodes={nodes}>
        <Probe />
        <div style={{ width: 800, height: 600 }}>
          <FlowCanvas />
        </div>
      </FlowEditorProvider>
    </NextIntlClientProvider>,
  );
}
const node = (container: HTMLElement, key: string) => container.querySelector<HTMLElement>(`.react-flow__node[data-id="${key}"]`)!;

describe('lienzo con teclado', () => {
  it('Enter abre el panel del nodo enfocado', async () => {
    const { container } = open();
    const hello = node(container, 'hello');
    expect(hello).toHaveAttribute('tabindex', '0');
    act(() => hello.focus());
    fireEvent.keyDown(hello, { key: 'Enter' });
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Enviar mensaje');
    expect(screen.getByLabelText('Texto enviado al cliente')).toHaveValue('Hola');
  });

  it('Enter dentro de un campo del nodo no lo abre otra vez ni se cuela', () => {
    const { container } = open();
    const hello = node(container, 'hello');
    const inner = document.createElement('input');
    hello.append(inner);
    fireEvent.keyDown(inner, { key: 'Enter' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('otras teclas no abren nada', () => {
    const { container } = open();
    fireEvent.keyDown(node(container, 'hello'), { key: 'a' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('cada nodo tiene nombre y descripción en español', () => {
    const { container } = open();
    const hello = node(container, 'hello');
    expect(hello).toHaveAttribute('aria-label', 'Enviar mensaje: hello');
    expect(hello).toHaveAttribute('aria-roledescription', 'nodo');
    const help = container.querySelector(`#${hello.getAttribute('aria-describedby')}`);
    expect(help?.textContent).toMatch(/Intro abre el nodo/);
    expect(node(container, 'start')).toHaveAttribute('aria-label', 'Inicio: start, Entrada');
  });

  it('los controles y el minimapa están en español', () => {
    open();
    expect(screen.getByRole('button', { name: 'Acercar' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Alejar' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ver todo el flujo' })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/Zoom In|Fit View|Press enter/);
  });

  it('devuelve el contorno de foco que React Flow quita a los nodos', () => {
    const { container } = open();
    const rule = container.querySelector('style')?.textContent ?? '';
    expect(container.querySelector('.react-flow')?.closest('.flow-canvas')).not.toBeNull();
    expect(rule).toMatch(/\.flow-canvas \.react-flow__node\.selectable:focus-visible\s*\{[^}]*outline: 2px solid var\(--ring\)/);
  });
});

describe('Ordenar', () => {
  it('coloca los nodos otra vez y cuenta como cambio', async () => {
    open();
    expect(seen.editor.dirty).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Ordenar nodos' }));
    await waitFor(() => expect(seen.editor.dirty).toBe(true));
    const ys = ['start', 'hello', 'bye'].map((k) => seen.editor.state.nodes.find((n) => n.node_key === k)!.position_y!);
    expect(ys[0]).toBeLessThan(ys[1]);
    expect(ys[1]).toBeLessThan(ys[2]);
  });
});

describe('altura de un nodo', () => {
  const buttons = (n: number): FlowNodeRow['config'] => ({
    text: 'x',
    buttons: Array.from({ length: n }, (_, i) => ({ reply_id: `b${i}`, title: 't', next_node_key: '' })),
  });
  it('cuenta las filas de opciones para que un nodo no tape al siguiente', () => {
    const plain = { node_key: 'a', node_type: 'send_message' as const, config: {} };
    const menu = { node_key: 'm', node_type: 'send_buttons' as const, config: buttons(3) };
    expect(nodeHeight(menu)).toBeGreaterThan(nodeHeight(plain));
  });
  it('usa la medida real cuando la hay', () => {
    expect(nodeHeight({ node_key: 'a', node_type: 'end', config: {} }, 173)).toBe(173);
  });
});
