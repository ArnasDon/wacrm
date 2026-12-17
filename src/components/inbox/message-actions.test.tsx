import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Message } from '@/types';
import { MessageActions } from './message-actions';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, values?: { emoji?: string }) => values?.emoji ?? key,
}));

const message = {
  id: 'm', conversation_id: 'A', sender_type: 'customer', content_type: 'text',
  content_text: 'hola', status: 'delivered', created_at: '2026-12-16T12:00:00Z',
} as Message;
const onReply = vi.fn();
const onReact = vi.fn();
const onOpen = vi.fn();

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  render(
    <MessageActions message={message} onReply={onReply} onReact={onReact} tabStop>
      <button onClick={onOpen}>burbuja</button>
      <img alt="foto" />
    </MessageActions>
  );
});
afterEach(() => vi.useRealTimers());

const finger = { pointerType: 'touch', isPrimary: true, clientX: 50, clientY: 50 };
const hold = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const sheet = () => screen.queryByRole('menu');

it('the toolbar takes no taps while it cannot be seen (MOB-001)', () => {
  const toolbar = document.querySelector('[data-message-toolbar]')!;
  expect(toolbar).toHaveClass('opacity-0', 'pointer-events-none');
  // Every state that shows it gives the taps back.
  for (const name of toolbar.classList)
    if (name.endsWith(':opacity-100'))
      expect(toolbar).toHaveClass(name.replace('opacity-100', 'pointer-events-auto'));
});

it('touch and hold opens reply, react and copy', async () => {
  const bubble = screen.getByText('burbuja');
  fireEvent.pointerDown(bubble, finger);
  await hold(400);
  expect(sheet()).toBeNull();
  await hold(100);
  expect(sheet()).toBeVisible();
  // Lifting the finger does not press what was under it.
  fireEvent.pointerUp(bubble, finger);
  fireEvent.click(bubble);
  expect(onOpen).not.toHaveBeenCalled();
  expect(screen.getByRole('menuitem', { name: 'copyText' })).toBeVisible();
  fireEvent.click(screen.getByRole('menuitem', { name: 'reply' }));
  expect(onReply).toHaveBeenCalledOnce();
});

it('reacts from the sheet', async () => {
  fireEvent.pointerDown(screen.getByText('burbuja'), finger);
  await hold(500);
  fireEvent.click(screen.getByRole('menuitem', { name: '👍' }));
  expect(onReact).toHaveBeenCalledWith('👍');
});

it.each([
  ['scrolling', 'burbuja', (node: Element) => fireEvent.pointerMove(node, { ...finger, clientY: 80 })],
  ['a short tap', 'burbuja', (node: Element) => fireEvent.pointerUp(node, finger)],
  ['holding a photo, which has the system menu', 'foto', () => {}],
])('%s opens nothing', async (_name, target, move) => {
  const node = target === 'foto' ? screen.getByAltText('foto') : screen.getByText(target);
  fireEvent.pointerDown(node, finger);
  move(node);
  await hold(1000);
  expect(sheet()).toBeNull();
});

it('is one stop for Tab: its buttons are reached with the arrows (A11Y-014)', () => {
  expect(screen.getByRole('article')).toHaveAttribute('tabindex', '0');
  for (const button of document.querySelectorAll('[data-message-toolbar] button'))
    expect(button).toHaveAttribute('tabindex', '-1');
});
