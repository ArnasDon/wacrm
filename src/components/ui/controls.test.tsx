// Nombres, asociación de etiquetas y errores de los componentes base
// (A11Y-005, A11Y-009; A11Y-004 y A11Y-008 los usan desde las pantallas).
import { render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it } from 'vitest';
import en from '../../../messages/en.json';
import es from '../../../messages/es.json';
import ko from '../../../messages/ko.json';
import { CardTitle } from './card';
import { Checkbox } from './checkbox';
import { Dialog, DialogContent, DialogFooter, DialogTitle } from './dialog';
import { Field } from './field';
import { GATE_REASONS, GatedButton } from './gated-button';
import { IconButton } from './icon-button';
import { Input } from './input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './select';
import { Sheet, SheetContent, SheetTitle } from './sheet';
import { Switch } from './switch';
import { Textarea } from './textarea';

const show = (ui: React.ReactNode) => render(
  <NextIntlClientProvider locale="es" timeZone="UTC" messages={es}>{ui}</NextIntlClientProvider>,
);

describe('Field', () => {
  it.each([
    ['Input', 'textbox', (control: object) => <Input {...control} />],
    ['Textarea', 'textbox', (control: object) => <Textarea {...control} />],
    ['Select', 'combobox', (control: object) => (
      <Select><SelectTrigger {...control}><SelectValue /></SelectTrigger>
        <SelectContent><SelectItem value="a">A</SelectItem></SelectContent></Select>
    )],
    ['Switch', 'switch', (control: object) => <Switch {...control} />],
    ['Checkbox', 'checkbox', (control: object) => <Checkbox {...control} />],
  ])('%s recibe nombre, ayuda y error', (_name, role, control) => {
    show(<Field label="Teléfono" hint="Con código de país" error="Falta el número">{control}</Field>);
    const element = screen.getByRole(role, { name: 'Teléfono' });
    expect(element).toHaveAccessibleDescription('Con código de país Falta el número');
    expect(element).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('alert')).toHaveTextContent('Falta el número');
  });

  it('sin error no marca el campo ni anuncia nada', () => {
    show(<Field label="Teléfono" error={null}>{(control) => <Input {...control} />}</Field>);
    const input = screen.getByRole('textbox', { name: 'Teléfono' });
    expect(input).not.toHaveAttribute('aria-invalid');
    expect(input).not.toHaveAttribute('aria-describedby');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('nombres', () => {
  it('un botón de icono se llama como su etiqueta', () => {
    show(<IconButton label="Eliminar a Ana"><svg /></IconButton>);
    expect(screen.getByRole('button', { name: 'Eliminar a Ana' })).toHaveAttribute('title', 'Eliminar a Ana');
  });

  it('un GatedButton de icono toma el nombre de su título, también desactivado', () => {
    const { rerender } = show(<GatedButton size="icon" title="Plantillas"><svg /></GatedButton>);
    expect(screen.getByRole('button', { name: 'Plantillas' })).toBeEnabled();
    rerender(
      <NextIntlClientProvider locale="es" timeZone="UTC" messages={es}>
        <GatedButton size="icon" title="Plantillas" canAct={false} gateReason="send messages"><svg /></GatedButton>
      </NextIntlClientProvider>,
    );
    expect(screen.getByRole('button', { name: 'Plantillas' })).toBeDisabled();
    expect(screen.getByTitle('Solo lectura: tu rol no puede enviar mensajes')).toBeInTheDocument();
  });

  it('el texto visible de un GatedButton sigue siendo su nombre', () => {
    show(<GatedButton title="Ayuda">Crear embudo</GatedButton>);
    expect(screen.getByRole('button', { name: 'Crear embudo' })).toBeInTheDocument();
  });

  it('diálogos y paneles se cierran en el idioma de la aplicación', () => {
    const { unmount } = show(<Dialog open><DialogContent><DialogTitle>Uno</DialogTitle><DialogFooter showCloseButton /></DialogContent></Dialog>);
    expect(screen.getAllByRole('button', { name: 'Cerrar' })).toHaveLength(2);
    unmount();
    show(<Sheet open><SheetContent><SheetTitle>Dos</SheetTitle></SheetContent></Sheet>);
    expect(screen.getByRole('button', { name: 'Cerrar' })).toBeInTheDocument();
  });

  it('cada motivo de solo lectura está en los tres idiomas', () => {
    for (const messages of [es, en, ko]) {
      expect(Object.keys(messages.Ui.readOnly).sort()).toEqual(Object.values(GATE_REASONS).sort());
    }
  });
});

it('CardTitle es un encabezado solo si se le da nivel', () => {
  show(<><CardTitle>Suelto</CardTitle><CardTitle level={1}>Entrar</CardTitle></>);
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Entrar');
  expect(screen.getAllByRole('heading')).toHaveLength(1);
});
