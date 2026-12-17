// UX-010: lo que falla en las pantallas de la IA se dice en el idioma de la
// persona, con la causa que el servidor nombra por su código.
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { renderEs } from '@/components/contacts/testing';

const toasts = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), warning: vi.fn() }));
vi.mock('sonner', () => ({ toast: toasts }));
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => ({ accountId: 'acct', accountRole: 'owner', isOwner: true, profileLoading: false }) }));
vi.mock('@/hooks/use-workspace-permissions', () => ({ useWorkspacePermissions: () => ({ can: () => true }) }));

import { AiKnowledgeCard } from './ai-knowledge';
import { ProposeLearning } from './ai-learning';

const answers: Record<string, () => Response> = {};
beforeEach(() => {
  vi.clearAllMocks();
  for (const key of Object.keys(answers)) delete answers[key];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) =>
    answers[`${init?.method ?? 'GET'} ${url}`]?.() ?? Response.json({ documents: [] })));
});

it('la base de conocimiento no carga: por su estado, no con el texto del servidor', async () => {
  answers['GET /api/ai/knowledge'] = () => Response.json({ error: 'Failed to load knowledge base' }, { status: 500 });
  renderEs(<AiKnowledgeCard accountId="acct" canEdit hasEmbeddingsKey />);
  await waitFor(() => expect(toasts.error).toHaveBeenCalledWith('Algo falló de nuestro lado. Inténtalo de nuevo en un momento.'));
});

it('reindexar se detiene: dice qué lo detuvo', async () => {
  answers['POST /api/ai/knowledge/reindex'] = () =>
    Response.json({ success: false, reindexed: 2, code: 'rate_limited', error: 'Reindexed 2, then hit an error: OpenAI rate limit reached' });
  answers['GET /api/ai/knowledge'] = () => Response.json({ documents: [{ id: 'd', title: 'Precios', updated_at: '2026-12-16T12:00:00Z' }] });
  renderEs(<AiKnowledgeCard accountId="acct" canEdit hasEmbeddingsKey />);
  await screen.findByText('Precios');
  await act(async () => fireEvent.click(screen.getByRole('button', { name: /Reindexar/ })));
  expect(toasts.error).toHaveBeenCalledWith('La reindexación falló. El proveedor de IA alcanzó su límite');
});

it('una propuesta con datos personales lo explica', async () => {
  answers['POST /api/ai/learning'] = () => Response.json({ error: 'cualquier texto', code: 'personal_data' }, { status: 400 });
  renderEs(<ProposeLearning conversationId="c" />);
  fireEvent.click(screen.getByRole('button'));
  const submit = await screen.findByRole('dialog');
  await act(async () => fireEvent.submit(submit.querySelector('form')!));
  expect(toasts.error).toHaveBeenCalledWith('Quita los datos personales o sensibles e inténtalo de nuevo.');
});
