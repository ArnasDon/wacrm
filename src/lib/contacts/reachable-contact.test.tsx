// What the chat says about a contact WhatsApp shows without a number.
import { render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { expect, it, vi } from 'vitest';
import es from '../../../messages/es.json';

vi.mock('@/hooks/use-can', () => ({ useCan: () => true }));
vi.mock('@/lib/storage/upload-media', () => ({ MEDIA_MAX_BYTES_BY_KIND: {} }));
vi.mock('@/components/inbox/quick-reply-picker', () => ({ QuickReplyPicker: () => null }));
vi.mock('@/lib/supabase/client', () => {
  const query: Record<string, unknown> = {
    maybeSingle: async () => ({ data: { id: 'chat-2' }, error: null }),
  };
  for (const name of ['select', 'eq', 'order', 'limit', 'abortSignal']) query[name] = () => query;
  return { createClient: () => ({ from: () => query }) };
});

const { MessageComposer } = await import('@/components/inbox/message-composer');

const open = (props: { unreachable?: boolean; continuesIn?: string | null }) =>
  render(
    <NextIntlClientProvider locale="es" messages={es} timeZone="America/Lima">
      <MessageComposer
        conversationId="chat-1" sessionExpired={false} onSend={vi.fn()} onSendMedia={vi.fn()}
        onSendInteractive={vi.fn()} onOpenTemplates={vi.fn()} {...props}
      />
    </NextIntlClientProvider>,
  );
const field = () => document.querySelector('[data-composer-input]')!;

it('warns only when there is no way to answer yet', () => {
  const { unmount } = open({ unreachable: true });
  expect(field()).toHaveAccessibleDescription(/todavía no se le puede responder/);
  unmount();

  open({});
  expect(screen.queryByText(/no se le puede responder/)).toBeNull();
});

it('leads to the chat where the person writes now', async () => {
  open({ unreachable: true, continuesIn: 'other-contact' });
  expect(await screen.findByRole('link', { name: 'Abrir ese chat' })).toHaveAttribute('href', '/inbox/chat-2');
  expect(field()).toHaveAccessibleDescription(/ahora escribe desde otro chat/);
});
