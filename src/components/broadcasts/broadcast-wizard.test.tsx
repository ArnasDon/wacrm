// El asistente de difusiones: campos con su etiqueta y errores que no son los
// del proveedor.
import { render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import messages from '../../../messages/es.json';
import type { MessageTemplate } from '@/types';

const db = vi.hoisted(() => ({ error: null as { message: string } | null, fields: [] as unknown[] }));
const toasts = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock('sonner', () => ({ toast: toasts }));
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    from: (table: string) => {
      const query: Record<string, unknown> = {};
      for (const key of ['select', 'eq', 'order', 'limit', 'insert']) query[key] = () => query;
      query.maybeSingle = () => Promise.resolve({ data: null, error: null });
      query.then = (resolve: (value: unknown) => void) =>
        resolve(db.error ? { data: null, error: db.error } : { data: table === 'custom_fields' ? db.fields : [], error: null });
      return query;
    },
    auth: { getSession: () => Promise.resolve({ data: { session: { user: { id: 'u1' } } } }) },
  }),
}));
vi.mock('./use-audience-count', () => ({ useAudienceCount: () => ({ count: 5, loading: false, failed: false, retry: () => {} }) }));

import { Step1ChooseTemplate } from './step1-choose-template';
import { Step2SelectAudience } from './step2-select-audience';
import { Step3Personalize } from './step3-personalize';
import { Step4ScheduleSend } from './step4-schedule-send';

const show = (ui: ReactNode) =>
  render(<NextIntlClientProvider locale="es" timeZone="UTC" messages={messages}>{ui}</NextIntlClientProvider>);

const template = {
  id: 't1', name: 'promo', language: 'es', category: 'Marketing', status: 'APPROVED',
  body_text: 'Hola {{1}}, tu código es {{2}}', header_type: 'image', header_media_url: '',
} as unknown as MessageTemplate;

beforeEach(() => {
  db.error = null;
  db.fields = [];
  vi.clearAllMocks();
});

describe('etiquetas asociadas', () => {
  it('audiencia: campo, operador y valor', async () => {
    db.fields = [{ id: 'f1', field_name: 'Ciudad' }];
    show(<Step2SelectAudience audience={{ type: 'custom_field' }} onUpdate={() => {}} onNext={() => {}} onBack={() => {}} />);
    expect(await screen.findByLabelText('Campo')).toBeInstanceOf(HTMLSelectElement);
    expect(screen.getByLabelText('Operador')).toBeInstanceOf(HTMLSelectElement);
    expect(screen.getByLabelText('Valor')).toBeInstanceOf(HTMLInputElement);
  });

  it('audiencia: las opciones dicen si están elegidas', () => {
    show(<Step2SelectAudience audience={{ type: 'all' }} onUpdate={() => {}} onNext={() => {}} onBack={() => {}} />);
    expect(screen.getByRole('button', { name: /Todos los contactos/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /Filtrar por etiquetas/ })).toHaveAttribute('aria-pressed', 'false');
  });

  it('personalizar: imagen, tipo y valor de cada variable', () => {
    show(
      <Step3Personalize
        template={template}
        variables={{}}
        onUpdate={() => {}}
        headerMediaUrl=""
        onHeaderMediaUrlChange={() => {}}
        onNext={() => {}}
        onBack={() => {}}
      />,
    );
    expect(screen.getByLabelText('URL de la imagen')).toHaveAccessibleDescription(/Hace falta una URL de archivo/);
    expect(screen.getAllByRole('combobox', { name: 'Tipo' })).toHaveLength(2);
    expect(screen.getAllByLabelText('Valor fijo').length).toBeGreaterThanOrEqual(2);
    // Los avisos en español, y no el inglés que había.
    expect(document.body.textContent).not.toMatch(/Map every placeholder|A media URL|Enter value/);
    expect(screen.getByRole('status')).toHaveTextContent('Asigna cada variable antes de continuar');
  });

  it('personalizar: una URL no válida se señala en el campo', () => {
    show(
      <Step3Personalize
        template={template}
        variables={{ '1': { type: 'static', value: 'Ana' }, '2': { type: 'static', value: 'X1' } }}
        onUpdate={() => {}}
        headerMediaUrl="no es una url"
        onHeaderMediaUrlChange={() => {}}
        onNext={() => {}}
        onBack={() => {}}
      />,
    );
    const field = screen.getByLabelText('URL de la imagen');
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(field).toHaveAccessibleDescription(/URL http o https válida/);
    expect(screen.getByRole('button', { name: /Siguiente/ })).toBeDisabled();
  });

  it('enviar: el nombre de la difusión tiene etiqueta', () => {
    show(
      <Step4ScheduleSend
        name="" onNameChange={() => {}} template={template} audience={{ type: 'all' }}
        onSend={() => {}} onBack={() => {}} isProcessing={false} progress={0}
      />,
    );
    expect(screen.getByLabelText('Nombre de la difusión')).toBeRequired();
  });
});

describe('errores', () => {
  it('si fallan las plantillas, dice su frase y no la del proveedor', async () => {
    db.error = { message: 'permission denied for table message_templates' };
    show(<Step1ChooseTemplate selectedTemplate={null} onSelect={() => {}} onNext={() => {}} onBack={() => {}} />);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('No se pudieron cargar las plantillas');
    expect(document.body.textContent).not.toMatch(/permission denied/);
  });
});

describe('sin colores directos', () => {
  it('la vista previa no usa un color fijo', () => {
    show(
      <Step3Personalize
        template={{ ...template, header_type: 'text' } as MessageTemplate}
        variables={{}}
        onUpdate={() => {}}
        headerMediaUrl=""
        onHeaderMediaUrlChange={() => {}}
        onNext={() => {}}
        onBack={() => {}}
      />,
    );
    expect(document.body.innerHTML).not.toMatch(/#0e1a12/i);
  });
});
