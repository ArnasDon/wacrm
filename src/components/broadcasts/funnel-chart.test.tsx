import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { FunnelChart, funnelWidth } from './funnel-chart';

const steps = [
  { label: 'Enviados', value: 200, color: 'bg-primary' },
  { label: 'Entregados', value: 150, color: 'bg-teal-500' },
  { label: 'Leídos', value: 50, color: 'bg-info' },
  { label: 'Respondidos', value: 0, color: 'bg-indigo-500' },
];

describe('embudo de una difusión', () => {
  it('un paso sin respuestas no dibuja barra', () => {
    render(<FunnelChart title="Embudo" steps={steps} />);
    const widths = screen.getAllByTestId('funnel-bar').map((bar) => (bar as HTMLElement).style.width);
    expect(widths).toEqual(['100%', '75%', '25%', '0%']);
    expect(funnelWidth(0, 200)).toBe(0);
    expect(funnelWidth(1, 100000)).toBeGreaterThan(0);
  });

  it('la cifra y el porcentaje van fuera de la barra, en el color del texto', () => {
    render(<FunnelChart title="Embudo" steps={steps} />);
    const row = screen.getByText('Leídos').closest('li')!;
    const bar = within(row);
    expect(bar.getByText('50')).toBeInTheDocument();
    expect(row).toHaveTextContent('(25%)');
    // Nada de texto dentro del carril ni de la barra: así no depende del relleno.
    const track = screen.getAllByTestId('funnel-bar')[2].parentElement!;
    expect(track.textContent).toBe('');
    expect(row.querySelector('span.text-foreground')).not.toBeNull();
  });

  it('el título es un encabezado y sale traducido', () => {
    render(<FunnelChart title="Embudo" steps={steps} />);
    expect(screen.getByRole('heading', { name: 'Embudo' })).toBeInTheDocument();
    expect(screen.getByRole('list')).toBeInTheDocument();
  });

  it('con cero enviados no divide por cero', () => {
    render(<FunnelChart title="Embudo" steps={steps.map((s) => ({ ...s, value: 0 }))} />);
    expect(screen.getAllByText('(0%)')).toHaveLength(4);
  });
});

import { within } from '@testing-library/react';
