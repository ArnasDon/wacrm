import { expect, it } from 'vitest';
import type { Message } from '@/types';
import { sessionWindow } from './session-window';

const now = Date.parse('2026-12-16T12:00:00Z');
const HOUR = 3_600_000;
const row = (hoursAgo: number, sender_type: Message['sender_type'] = 'customer') =>
  ({
    sender_type,
    created_at: new Date(now - hoursAgo * HOUR).toISOString(),
  }) as Message;

it('counts minutes in the last hour (UX-008)', () => {
  expect(sessionWindow([row(23.5)], null, now)).toMatchObject({
    state: 'open',
    hours: 0,
    minutes: 30,
    soon: true,
  });
});

it('warns under four hours, not before', () => {
  expect(sessionWindow([row(20.1)], null, now)).toMatchObject({ soon: true, hours: 3 });
  expect(sessionWindow([row(2)], null, now)).toMatchObject({ soon: false, hours: 22 });
});

it('closes at 24 hours, whatever was sent afterwards', () => {
  expect(sessionWindow([row(24), row(1, 'agent')], null, now).state).toBe('expired');
});

it('uses the last customer message even when it is not loaded', () => {
  const sent = [row(1, 'agent')];
  expect(sessionWindow(sent, row(3).created_at, now)).toMatchObject({ state: 'open', hours: 21 });
  expect(sessionWindow(sent, null, now).state).toBe('never');
  expect(sessionWindow([], null, now).state).toBe('unknown');
});
