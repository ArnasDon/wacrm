import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import es from '../../../messages/es.json';
import type { ConversationAd } from '@/lib/attribution/conversation-ads';
import type { Message } from '@/types';

const db = vi.hoisted(() => ({
  rows: [] as unknown[],
  asked: [] as string[],
  changed: undefined as (() => void) | undefined,
  system: undefined as ((payload: object) => void) | undefined,
}));
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    storage: { from: (bucket: string) => ({ getPublicUrl: (path: string) => ({ data: { publicUrl: `https://files.test/${bucket}/${path}` } }) }) },
    from: () => {
      const query = {
        select: () => query,
        eq: (_column: string, id: string) => {
          db.asked.push(id);
          return query;
        },
        order: async () => ({ data: db.rows, error: null }),
      };
      return query;
    },
    channel: () => {
      const channel = {
        on: (type: string, _filter: object, run: (payload: object) => void) => {
          if (type === 'system') db.system = run;
          else db.changed = run as () => void;
          return channel;
        },
        subscribe: () => channel,
      };
      return channel;
    },
    removeChannel: vi.fn(),
  }),
}));

import { MessageBubble } from './message-bubble';
import { useConversationAds } from './use-conversation-ads';

const ad = (extra: Partial<ConversationAd> = {}): ConversationAd => ({
  id: 'ad1', wamid: 'w1', album: false, is_post: false, is_video: false, reference: '1202', headline: 'Suculentas',
  body: 'Ya están aquí', source_url: 'https://fb.me/x', image_path: 'account-1/ads/ad1', occurred_at: '2026-12-17T12:00:00Z',
  ...extra,
});
const message = {
  id: 'm1', message_id: 'w1', conversation_id: 'A', sender_type: 'customer', content_type: 'text', content_text: 'hola',
  status: 'delivered', created_at: '2026-12-17T12:00:00Z',
} as Message;
const show = (value?: ConversationAd) =>
  render(
    <NextIntlClientProvider locale="es" messages={es} timeZone="America/Lima">
      <MessageBubble message={message} author="Ana" ad={value} />
    </NextIntlClientProvider>
  );

describe('the card of the ad', () => {
  it('image, headline and a link that does not say where it comes from', () => {
    show(ad());
    expect(screen.getByText('Viene de este anuncio')).toBeVisible();
    expect(screen.getByText('Suculentas')).toBeVisible();
    expect(screen.getByRole('img', { name: 'Imagen del anuncio' })).toHaveAttribute('src', 'https://files.test/chat-media/account-1/ads/ad1');
    const link = screen.getByRole('link', { name: 'Ver anuncio' });
    expect(link).toHaveAttribute('href', 'https://fb.me/x');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('headline and reference when there is no image, or it does not open', () => {
    const { unmount } = show(ad({ image_path: null }));
    expect(screen.queryByRole('img', { name: 'Imagen del anuncio' })).toBeNull();
    expect(screen.getByText('Referencia 1202')).toBeVisible();
    unmount();
    show(ad());
    fireEvent.error(screen.getByRole('img', { name: 'Imagen del anuncio' }));
    expect(screen.queryByRole('img', { name: 'Imagen del anuncio' })).toBeNull();
    expect(screen.getByText('Referencia 1202')).toBeVisible();
  });

  it.each(['http://fb.me/x', 'javascript:alert(1)', null])('no link to %s', (source_url) => {
    show(ad({ source_url }));
    expect(screen.getByText('Suculentas')).toBeVisible();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('tells a post and a video apart', () => {
    show(ad({ is_post: true, is_video: true }));
    expect(screen.getByText(/Viene de esta publicación · video/)).toBeVisible();
    expect(screen.getByRole('link', { name: 'Ver publicación' })).toBeVisible();
  });

  it('nothing in an organic chat', () => {
    show();
    expect(screen.queryByTestId('message-ad')).toBeNull();
  });
});

describe('the ads of the open chat', () => {
  beforeEach(() => {
    db.rows = [];
    db.asked = [];
  });
  const open = (id = 'A') =>
    renderHook((props: { id: string }) => useConversationAds(props.id, messages, false, 0), { initialProps: { id } });
  const messages = [message];

  it('an ad saved after its message appears by itself, and its image later', async () => {
    const { result } = open();
    await waitFor(() => expect(db.asked).toEqual(['A']));
    db.rows = [ad({ image_path: null })];
    act(() => db.changed!());
    await waitFor(() => expect(result.current.get('m1')?.image_path).toBeNull());
    db.rows = [ad()];
    act(() => db.changed!());
    await waitFor(() => expect(result.current.get('m1')?.image_path).toBe('account-1/ads/ad1'));
  });

  it('what came in while joining is read when the channel is ready', async () => {
    const { result } = open();
    await waitFor(() => expect(db.asked).toEqual(['A']));
    db.rows = [ad()];
    await waitFor(() => expect(db.system).toBeDefined());
    act(() => db.system!({ extension: 'postgres_changes', status: 'ok' }));
    await waitFor(() => expect(result.current.size).toBe(1));
  });

  it('another chat does not show those of the one before', async () => {
    db.rows = [ad()];
    const { result, rerender } = open();
    await waitFor(() => expect(result.current.size).toBe(1));
    rerender({ id: 'B' });
    expect(result.current.size).toBe(0);
  });
});
