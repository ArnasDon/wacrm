import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useEffect, useState } from 'react';
import { useBackToClose } from './back-layers';
import { chatIdFromPath, closeChat, openChat } from './navigation';

const back = async (action: () => void = () => window.history.back()) => {
  await act(async () => {
    action();
    // jsdom fires popstate in a later task, like browsers do.
    await new Promise((resolve) => setTimeout(resolve, 60));
  });
};
let phone = true;
let layers: Record<string, (open: boolean) => void> = {};
function Layer({ name }: { name: string }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    layers[name] = setOpen;
  }, [name]);
  useBackToClose(open, () => setOpen(false));
  return open ? <p>{name}</p> : null;
}
const set = (name: string, open: boolean) => act(() => layers[name](open));

beforeEach(() => {
  phone = true;
  layers = {};
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query) => ({ matches: phone, media: query }) as MediaQueryList
  );
  window.history.pushState(null, '', '/inbox');
  openChat('A', true);
  render(
    <>
      <Layer name="profile" />
      <Layer name="sheet" />
    </>
  );
});
afterEach(() => vi.restoreAllMocks());

it('Back closes the layer on top first, and then leaves the chat (MOB-004)', async () => {
  set('profile', true);
  set('sheet', true);
  await back();
  expect(screen.queryByText('sheet')).toBeNull();
  expect(screen.getByText('profile')).toBeVisible();
  await back();
  expect(screen.queryByText('profile')).toBeNull();
  expect(window.location.pathname).toBe('/inbox/A');
  await back();
  expect(window.location.pathname).toBe('/inbox');
});

it('closing one by hand does not cost an extra Back', async () => {
  set('sheet', true);
  set('sheet', false);
  expect(window.location.pathname).toBe('/inbox/A');
  await back();
  expect(window.location.pathname).toBe('/inbox');
});

it('one sheet that opens another uses the same entry', async () => {
  set('sheet', true);
  const { length } = window.history;
  set('sheet', false);
  set('profile', true);
  expect(window.history.length).toBe(length);
  await back();
  expect(screen.queryByText('profile')).toBeNull();
  expect(window.location.pathname).toBe('/inbox/A');
});

it('a layer closed by hand over another does not hide the one below', async () => {
  set('profile', true);
  set('sheet', true);
  set('sheet', false);
  await back();
  expect(screen.queryByText('profile')).toBeNull();
  expect(window.location.pathname).toBe('/inbox/A');
});

it('leaves the history alone on a wide screen', () => {
  phone = false;
  const { length } = window.history;
  set('sheet', true);
  expect(window.history.length).toBe(length);
});

it('list, chat, arrow, Back: the chat does not open again', async () => {
  window.history.pushState(null, '', '/dashboard');
  window.history.pushState(null, '', '/inbox');
  openChat('B', true);
  await back(closeChat);
  expect(window.location.pathname).toBe('/inbox');
  await back();
  expect(window.location.pathname).toBe('/dashboard');
});

it('the arrow of a chat opened from a link goes to the list, not to what is behind', async () => {
  window.history.pushState(null, '', '/dashboard');
  window.history.pushState(null, '', '/inbox/B');
  await back(closeChat);
  expect(window.location.pathname).toBe('/inbox');
});

it('reads the chat from the path', () => {
  expect(chatIdFromPath('/inbox')).toBeNull();
  expect(chatIdFromPath('/inbox/B')).toBe('B');
  expect(chatIdFromPath('/inbox/B/more')).toBe('B');
  expect(chatIdFromPath('/inboxes/B')).toBeNull();
  expect(chatIdFromPath(null)).toBeNull();
});
