import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { INBOX_READ_EVENT } from '@/lib/inbox/read-queue';
import { INBOX_PULSE_EVENT, type InboxPulse } from '@/lib/inbox/pulse';
import { useTotalUnread } from './use-total-unread';
const mocks = vi.hoisted(() => ({
  pulse: vi.fn(),
  handlers: [] as Array<{
    event: string;
    table: string;
    callback: (payload: unknown) => void;
  }>,
  system: (payload: unknown) => {
    void payload;
  },
  accountId: 'A',
  user: { id: 'user' },
}));
vi.mock('@/hooks/use-auth', () => ({
  useAuth: () => ({ user: mocks.user, accountId: mocks.accountId }),
}));
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    rpc: (name: string, args: unknown) => mocks.pulse(name, args),
    channel: () => {
      const channel = {
        on: (
          type: string,
          filter: { event: string; table: string },
          callback: (payload: unknown) => void
        ) => {
          if (type === 'postgres_changes')
            mocks.handlers.push({ ...filter, callback });
          if (type === 'system') mocks.system = callback;
          return channel;
        },
        subscribe: () => channel,
      };
      return channel;
    },
    removeChannel: vi.fn(),
  }),
}));
const emit = (eventType: string, row: object) => {
  for (const { event, table, callback } of mocks.handlers)
    if (table === 'conversations' && event === eventType)
      callback({ eventType, new: row, old: row });
};
const Harness = () => <output data-testid="total">{useTotalUnread()}</output>;
const row = { id: 'conversation', unread_count: 2, unread_revision: 1 };
const pulse = (over: Partial<InboxPulse> = {}) => ({
  data: {
    at: '2026-12-16T12:00:00Z',
    unread: 1,
    queues: { all: 1, mine: 0, unassigned: 1, ai: 1, team: 0 },
    rows: [{ ...row, updated_at: '2026-12-16T11:00:00Z', last_inbox_message_id: null }],
    more: false,
    notifications: 0,
    ringing: null,
    calls: false,
    access: 'a',
    ...over,
  },
  error: null,
});
const total = () => screen.getByTestId('total');
const loaded = (value = '1') =>
  waitFor(() => expect(total()).toHaveTextContent(value));
beforeEach(() => {
  mocks.accountId = 'A';
  mocks.handlers = [];
  mocks.pulse.mockReset().mockResolvedValue(pulse());
});
it('reconciles receipts and ignores stale events without summing messages', async () => {
  render(<Harness />);
  await loaded();
  fireEvent(
    window,
    new CustomEvent(INBOX_READ_EVENT, {
      detail: {
        conversation_id: row.id,
        acknowledged_ids: ['id'],
        unread_count: 0,
        unread_revision: 2,
      },
    })
  );
  expect(total()).toHaveTextContent('0');
  act(() => emit('UPDATE', row));
  expect(total()).toHaveTextContent('0');
});
it('never exposes the previous account total while the next account loads', async () => {
  const view = render(<Harness />);
  await loaded();
  mocks.pulse.mockImplementation(() => new Promise(() => {}));
  mocks.accountId = 'B';
  view.rerender(<Harness />);
  expect(total()).toHaveTextContent('0');
});
it('a snapshot started before deletion cannot resurrect the deleted conversation', async () => {
  render(<Harness />);
  await loaded();
  let release!: (value: unknown) => void;
  mocks.pulse.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = resolve;
      })
  );
  fireEvent(window, new Event('online'));
  await waitFor(() => expect(mocks.pulse).toHaveBeenCalledTimes(2));
  act(() => emit('DELETE', { id: row.id }));
  await act(async () => release(pulse()));
  expect(total()).toHaveTextContent('0');
});
it('bounds silent event loss with a compact visible-only reconciliation', async () => {
  vi.useFakeTimers();
  const view = render(<Harness />);
  try {
    act(() => mocks.system({ extension: 'postgres_changes', status: 'ok' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(total()).toHaveTextContent('1');
    mocks.pulse.mockResolvedValue(pulse({ unread: 0, rows: [{ ...pulse().data.rows[0], unread_count: 0, unread_revision: 2 }] }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });
    expect(total()).toHaveTextContent('0');
    const calls = mocks.pulse.mock.calls.length;
    const visibility = vi
      .spyOn(document, 'visibilityState', 'get')
      .mockReturnValue('hidden');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(mocks.pulse).toHaveBeenCalledTimes(calls);
    visibility.mockRestore();
  } finally {
    view.unmount();
    vi.useRealTimers();
  }
});

it('one small request per cycle, however many chats there are (SCALE-001)', async () => {
  vi.useFakeTimers();
  // 3,000 unread out of 10,000: the first answer names 500 of them.
  const rows = Array.from({ length: 500 }, (_, i) => ({
    id: `c${i}`, unread_count: 1, unread_revision: 1, updated_at: '2026-12-16T11:00:00Z', last_inbox_message_id: null,
  }));
  mocks.pulse.mockResolvedValueOnce(pulse({ unread: 3000, rows, more: true }));
  const view = render(<Harness />);
  try {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(total()).toHaveTextContent('3000');
    mocks.pulse.mockResolvedValue(pulse({ unread: 3000, rows: [] }));
    await act(async () => {
      mocks.system({ extension: 'postgres_changes', status: 'ok' });
      await vi.advanceTimersByTimeAsync(0);
    });
    mocks.pulse.mockClear();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(mocks.pulse).toHaveBeenCalledTimes(4);
    expect(mocks.pulse.mock.calls.at(-1)).toEqual(['inbox_pulse', { p_since: '2026-12-16T11:59:00.000Z' }]);
    expect(total()).toHaveTextContent('3000');
    act(() => emit('UPDATE', { id: 'c1', unread_count: 0, unread_revision: 2 }));
    expect(total()).toHaveTextContent('2999');
  } finally {
    view.unmount();
    vi.useRealTimers();
  }
});

it('a lost deletion is corrected by what the server counts', async () => {
  render(<Harness />);
  await loaded();
  mocks.pulse.mockResolvedValue(pulse({ unread: 0, rows: [] }));
  fireEvent(window, new Event('online'));
  await loaded('0');
});

it('hands the pulse over, and asks for the permissions again only when they changed', async () => {
  const heard = vi.fn();
  const permissions = vi.fn();
  window.addEventListener(INBOX_PULSE_EVENT, heard);
  window.addEventListener('workspace-permissions-updated', permissions);
  render(<Harness />);
  await loaded();
  fireEvent(window, new Event('online'));
  await waitFor(() => expect(heard).toHaveBeenCalledTimes(2));
  expect(heard.mock.calls.map(([event]) => event.detail.initial)).toEqual([true, false]);
  expect(permissions).not.toHaveBeenCalled();
  mocks.pulse.mockResolvedValue(pulse({ access: 'b' }));
  fireEvent(window, new Event('online'));
  await waitFor(() => expect(permissions).toHaveBeenCalledOnce());
  window.removeEventListener(INBOX_PULSE_EVENT, heard);
  window.removeEventListener('workspace-permissions-updated', permissions);
});

it('when the server cannot answer, the last total stays', async () => {
  render(<Harness />);
  await loaded();
  mocks.pulse.mockResolvedValue({ data: null, error: { message: 'down' } });
  fireEvent(window, new Event('online'));
  await waitFor(() => expect(mocks.pulse).toHaveBeenCalledTimes(2));
  await act(async () => {});
  expect(total()).toHaveTextContent('1');
});
