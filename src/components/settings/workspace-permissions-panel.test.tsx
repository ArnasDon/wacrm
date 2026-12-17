import { render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';

import messages from '../../../messages/es.json';
import { WorkspacePermissionsPanel } from './workspace-permissions-panel';

const auth = vi.hoisted(() => ({ isOwner: false }));
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => auth }));

afterEach(() => vi.unstubAllGlobals());

const setting = (permission: string, configurable: boolean) => ({
  permission, role: 'supervisor', default_allowed: false, override_allowed: null, configurable,
});

const open = async (isOwner: boolean) => {
  auth.isOwner = isOwner;
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({
    settings: [
      setting('members.manage', isOwner),
      setting('contacts.export', isOwner),
      setting('reports.read', true),
    ],
  })));
  render(
    <NextIntlClientProvider locale="es" messages={messages}>
      <WorkspacePermissionsPanel />
    </NextIntlClientProvider>,
  );
  await screen.findByText(messages.Settings.permissions.actions.members_manage);
};

// 2A: quien administra ve por qué esos dos permisos no se pueden cambiar.
it('explica que gestionar miembros y exportar contactos los delega el propietario', async () => {
  await open(false);
  await waitFor(() => expect(screen.getAllByText(messages.Settings.permissions.ownerDelegates)).toHaveLength(2));
  const manage = screen.getByRole('combobox', { name: new RegExp(messages.Settings.permissions.actions.members_manage) });
  expect((manage as HTMLSelectElement).disabled).toBe(true);
  expect(manage.getAttribute('aria-describedby')).toBeTruthy();
});

it('al propietario no se lo explica: puede cambiarlos', async () => {
  await open(true);
  await waitFor(() => expect(screen.getAllByRole('combobox').length).toBeGreaterThan(3));
  expect(screen.queryByText(messages.Settings.permissions.ownerDelegates)).toBeNull();
});
