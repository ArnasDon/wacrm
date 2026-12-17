import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { renderEs } from '@/components/contacts/testing';

const auth = vi.hoisted(() => ({ account: { timezone: 'America/Lima' }, canEditSettings: true, refreshProfile: vi.fn(async () => {}) }));
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => auth }));
const { TimezoneCard } = await import('./timezone-card');

const request = vi.fn(async () => Response.json({ timezone: 'America/Bogota' }));
beforeEach(() => {
  auth.canEditSettings = true;
  vi.stubGlobal('fetch', request);
});

it('se elige, se guarda y el resto de la aplicación la recibe (D-3)', async () => {
  renderEs(<TimezoneCard />);
  const select = screen.getByLabelText('Zona horaria');
  expect(select).toHaveDisplayValue('America/Lima');
  expect(screen.getByRole('button', { name: 'Guardar zona horaria' })).toBeDisabled();
  const lima = screen.getByText(/Ahora son las/).textContent;
  fireEvent.change(select, { target: { value: 'Asia/Tokyo' } });
  expect(screen.getByText(/Ahora son las/).textContent).not.toBe(lima);
  fireEvent.change(select, { target: { value: 'America/Bogota' } });
  fireEvent.click(screen.getByRole('button', { name: 'Guardar zona horaria' }));
  await waitFor(() => expect(auth.refreshProfile).toHaveBeenCalledOnce());
  expect(request).toHaveBeenCalledWith('/api/account/timezone', expect.objectContaining({ method: 'PUT', body: '{"timezone":"America/Bogota"}' }));
});

it('un fallo no se da por guardado', async () => {
  request.mockResolvedValueOnce(Response.json({}, { status: 500 }));
  renderEs(<TimezoneCard />);
  fireEvent.change(screen.getByLabelText('Zona horaria'), { target: { value: 'America/Bogota' } });
  fireEvent.click(screen.getByRole('button', { name: 'Guardar zona horaria' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Guardar zona horaria' })).toBeEnabled());
  expect(auth.refreshProfile).not.toHaveBeenCalled();
});

it('el resto del equipo la ve sin poder cambiarla', () => {
  auth.canEditSettings = false;
  renderEs(<TimezoneCard />);
  expect(screen.getByLabelText('Zona horaria')).toBeDisabled();
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.getByText('Solo el propietario o un administrador pueden cambiarla.')).toBeVisible();
});
