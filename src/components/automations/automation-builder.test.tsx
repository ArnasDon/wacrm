import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next-intl', () => ({ useTranslations: () => Object.assign((key: string) => key, { has: () => true }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    from: () => {
      const query = {
        select: () => query,
        eq: () => query,
        order: () => query,
        then: (resolve: (value: unknown) => unknown) =>
          Promise.resolve({ data: [], error: null }).then(resolve),
      };
      return query;
    },
  }),
}));

import type { AutomationTriggerType } from '@/types';
import { AutomationBuilder, type BuilderStep } from './automation-builder';

const open = (trigger_type: AutomationTriggerType, steps: BuilderStep[] = []) =>
  render(
    <AutomationBuilder
      initial={{ name: 'Prueba', description: '', trigger_type, trigger_config: {}, is_active: false, steps }}
    />,
  );
const options = (select: HTMLElement) =>
  within(select).getAllByRole('option').filter((o) => !(o as HTMLOptionElement).disabled)
    .map((o) => (o as HTMLOptionElement).value);

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () =>
    Response.json({
      members: [
        { user_id: 'agent', full_name: 'Ana', role: 'agent' },
        { user_id: 'viewer', full_name: 'Vera', role: 'viewer' },
      ],
    }),
  ));
});

describe('trigger picker', () => {
  it('offers only triggers that run', () => {
    open('new_message_received');
    fireEvent.click(screen.getByText('triggers.new_message_received.label'));
    const offered = options(screen.getByRole('combobox'));
    expect(offered).toContain('tag_added');
    expect(offered).not.toContain('time_based');
    expect(offered).not.toContain('conversation_assigned');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each<AutomationTriggerType>(['time_based', 'conversation_assigned'])(
    'says that a saved %s automation does not run',
    (type) => {
      open(type);
      expect(screen.getByRole('alert')).toHaveTextContent('unsupportedTrigger');
      expect(screen.getByRole('combobox')).toHaveValue(type);
      expect(options(screen.getByRole('combobox'))).not.toContain(type);
    },
  );
});

it('assigns chats only to people who can reply', async () => {
  open('new_message_received', [
    { cid: 'c1', step_type: 'assign_conversation', step_config: { mode: 'specific', agent_id: '' } },
  ]);
  fireEvent.click(screen.getByText('steps.assign_conversation'));
  expect(await screen.findByRole('option', { name: 'Ana' })).toBeInTheDocument();
  expect(screen.queryByRole('option', { name: 'Vera' })).toBeNull();
});
