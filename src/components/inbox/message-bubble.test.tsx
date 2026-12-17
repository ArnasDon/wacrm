import { fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import es from '../../../messages/es.json';
import type { OutgoingMessage } from '@/lib/inbox/outgoing';
import type { Message } from '@/types';
import { MessageBubble } from './message-bubble';

const message = (extra: Partial<OutgoingMessage>) =>
  ({
    id: 'm', conversation_id: 'A', sender_type: 'agent', content_type: 'text',
    content_text: 'hola', status: 'sent', created_at: '2026-12-16T12:00:00Z', ...extra,
  }) as Message;
const actions = { onRetry: vi.fn(), onEdit: vi.fn(), onDiscard: vi.fn() };
const show = (extra: Partial<OutgoingMessage>, props = {}) =>
  render(
    <NextIntlClientProvider locale="es" messages={es} timeZone="America/Lima">
      <MessageBubble message={message(extra)} author="Ana" {...props} />
    </NextIntlClientProvider>
  );

describe('author and delivery without relying on side or colour (A11Y-006)', () => {
  it.each([
    ['sending', 'Enviando'], ['sent', 'Enviado'], ['delivered', 'Entregado'],
    ['read', 'Leído'], ['failed', 'No entregado'],
  ] as const)('%s reads «%s»', (status, label) => {
    show({ status });
    expect(screen.getByText('Ana:', { exact: false })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: label })).toBeInTheDocument();
  });

  it('its hour is the one of the business, not of this device', () => {
    vi.stubEnv('TZ', 'Asia/Seoul');
    show({});
    expect(screen.getByText('07:00')).toBeVisible();
    vi.unstubAllEnvs();
  });

  it('a failed message says so in text', () => {
    show({ status: 'failed' });
    expect(screen.getByText('No entregado')).toBeVisible();
  });
});

describe('why Meta did not deliver it', () => {
  it('in our words for the frequent codes', () => {
    show({ status: 'failed', error_code: 131047, error_title: 'Re-engagement message' });
    expect(screen.getByText(/pasaron más de 24 horas/)).toBeVisible();
    expect(screen.queryByText(/Re-engagement/)).toBeNull();
  });
  it('quoting it for the rest', () => {
    show({ status: 'failed', error_code: 131053, error_title: 'Media upload error', error_details: 'Too big' });
    expect(screen.getByText(/WhatsApp respondió: Media upload error: Too big/)).toBeVisible();
  });
});

describe('what can be done with a message that did not go out (UX-001)', () => {
  it('try again, edit or discard', () => {
    show({ id: 'temp-1', status: 'failed', failure: 'offline' }, actions);
    expect(screen.getByText(/no había conexión/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    fireEvent.click(screen.getByRole('button', { name: 'Editar' }));
    fireEvent.click(screen.getByRole('button', { name: 'Descartar' }));
    for (const action of Object.values(actions)) expect(action).toHaveBeenCalledOnce();
  });

  it('one that may have been delivered is not called failed, nor sent again with one tap', () => {
    show({ id: 'temp-1', status: 'failed', failure: 'unconfirmed' }, actions);
    expect(screen.getByText(/Sin confirmar\. Comprueba/)).toBeVisible();
    expect(screen.queryByText('No entregado')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reintentar' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Editar' })).toBeVisible();
  });
});
