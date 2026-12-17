import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Rows every member of the account can read; another member created them.
const h = vi.hoisted(() => ({
  auth: {} as Record<string, unknown>,
  tables: {} as Record<string, Record<string, unknown>[]>,
}));
const translate = Object.assign(
  (key: string, values?: Record<string, unknown>) =>
    values ? `${key} ${Object.values(values).join(' ')}` : key,
  { rich: (key: string) => key },
);

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('next-intl', () => ({ useTranslations: () => translate, useLocale: () => 'es' }));
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => h.auth }));
vi.mock('@/hooks/use-theme', () => ({ useTheme: () => ({ mode: 'dark', theme: 'violet' }) }));
vi.mock('@/hooks/use-workspace-permissions', () => ({
  useWorkspacePermissions: () => ({ can: () => true, loading: false }),
}));
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    rpc: async () => ({ data: null, error: null }),
    from: (table: string) => {
      const filters: [string, unknown][] = [];
      const query = {
        select: () => query,
        order: () => query,
        // Deleting a shared tag takes a role this person lacks: no rows, no error.
        delete: () => (filters.push(['id', null]), query),
        eq: (key: string, value: unknown) => (filters.push([key, value]), query),
        then: (resolve: (value: unknown) => unknown) => {
          const data = (h.tables[table] ?? []).filter((row) =>
            filters.every(([key, value]) => row[key] === value),
          );
          return Promise.resolve({ data, count: data.length, error: null }).then(resolve);
        },
      };
      return query;
    },
  }),
}));

import { toast } from 'sonner';

import { SettingsOverview } from '@/components/settings/settings-overview';
import { TagManager } from '@/components/settings/tag-manager';
import { TemplateManager } from '@/components/settings/template-manager';

beforeEach(() => {
  h.auth = {
    user: { id: 'me' }, profile: null, accountId: 'acct', accountRole: 'admin',
    defaultCurrency: 'PEN', loading: false, profileLoading: false,
  };
  const shared = { user_id: 'teammate', account_id: 'acct', created_at: '2026-12-01T00:00:00Z' };
  h.tables = {
    tags: [{ ...shared, id: 't1', name: 'Mayorista', color: '#fff' }],
    message_templates: [{
      ...shared, id: 'm1', name: 'aviso_pedido', status: 'PENDING', category: 'Utility',
      language: 'es', body_text: 'Tu pedido va en camino',
    }],
  };
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ members: [], invitations: [] })));
});

describe('settings show what the company shares', () => {
  it('lists a tag created by a teammate', async () => {
    render(<TagManager />);
    expect(await screen.findByText('Mayorista')).toBeVisible();
  });

  it('keeps a tag that could not be deleted', async () => {
    render(<TagManager />);
    const tag = await screen.findByText('Mayorista');
    fireEvent.click(within(tag.closest('span')!).getByRole('button'));
    fireEvent.click(await screen.findByRole('button', { name: 'deleteTag' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('failedToDeleteTag'));
    expect(toast.success).not.toHaveBeenCalled();
    expect(screen.getByText('Mayorista')).toBeInTheDocument();
  });

  it('lists a template created by a teammate', async () => {
    render(<TemplateManager />);
    expect(await screen.findByText('aviso_pedido')).toBeVisible();
  });

  it('waits for the account before saying there is nothing', async () => {
    h.auth = { ...h.auth, accountId: null, profileLoading: true };
    const view = render(<TagManager />);
    expect(screen.queryByText('noTags')).toBeNull();
    h.auth = { ...h.auth, accountId: 'acct', profileLoading: false };
    view.rerender(<TagManager />);
    expect(await screen.findByText('Mayorista')).toBeVisible();
  });

  it('counts them in the overview', async () => {
    const { container } = render(<SettingsOverview onSelect={() => {}} />);
    await waitFor(() => expect(container.textContent).toMatch(/templatesCount 1/));
    expect(container.textContent).toMatch(/tagsCount 1/);
  });
});
