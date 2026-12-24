import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  listActiveWebhookEndpointsForEvent: vi.fn(),
  recordWebhookSuccess: vi.fn(),
  recordWebhookFailure: vi.fn(),
  isDeliverableUrl: vi.fn(async () => true),
}));

vi.mock('@/lib/webhooks/pinned-fetch', () => ({
  pinnedFetch: (url: string, init: RequestInit) => globalThis.fetch(url, init),
  isBlockedDestinationError: () => false,
}));
vi.mock('@/lib/db/repositories/platform.repo', () => ({
  listActiveWebhookEndpointsForEvent: mocks.listActiveWebhookEndpointsForEvent,
  recordWebhookSuccess: mocks.recordWebhookSuccess,
  recordWebhookFailure: mocks.recordWebhookFailure,
}));
vi.mock('@/lib/whatsapp/encryption', () => ({
  decrypt: (s: string) => s,
  encrypt: (s: string) => s,
}));
vi.mock('@/lib/webhooks/ssrf', () => ({
  isDeliverableUrl: mocks.isDeliverableUrl,
}));

import { dispatchAccountWebhookEvent, MAX_CONSECUTIVE_FAILURES } from './deliver';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.isDeliverableUrl.mockResolvedValue(true);
  mocks.listActiveWebhookEndpointsForEvent.mockResolvedValue([]);
  mocks.recordWebhookSuccess.mockResolvedValue(undefined);
  mocks.recordWebhookFailure.mockResolvedValue(null);
  vi.stubGlobal('fetch', vi.fn());
});
afterEach(() => vi.unstubAllGlobals());

describe('dispatchAccountWebhookEvent', () => {
  it('signs + POSTs (no redirect follow) and resets failure_count on success', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 } as Response);
    vi.stubGlobal('fetch', fetchMock);
    mocks.listActiveWebhookEndpointsForEvent.mockResolvedValue([
      { id: 'a', url: 'https://a.test/hook', secret: 's1' },
    ]);

    await dispatchAccountWebhookEvent('acct-1', 'message.received', { x: 1 });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, opts] = fetchMock.mock.calls[0];
    expect(url).toBe('https://a.test/hook');
    expect(opts.redirect).toBe('manual');
    expect(opts.headers['X-Wacrm-Event']).toBe('message.received');
    expect(opts.headers['X-Wacrm-Signature']).toMatch(/^t=\d+,v1=[0-9a-f]{64}$/);
    expect(JSON.parse(opts.body).id).toMatch(/[0-9a-f-]{36}/);
    expect(mocks.recordWebhookSuccess).toHaveBeenCalledWith('acct-1', 'a');
    expect(mocks.recordWebhookFailure).not.toHaveBeenCalled();
  });

  it('records an atomic failure when the endpoint errors', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 500 } as Response));
    mocks.listActiveWebhookEndpointsForEvent.mockResolvedValue([
      { id: 'b', url: 'https://b.test/hook', secret: 's2' },
    ]);

    await dispatchAccountWebhookEvent('acct-1', 'message.received', {});

    expect(mocks.recordWebhookFailure).toHaveBeenCalledWith(
      'acct-1',
      'b',
      MAX_CONSECUTIVE_FAILURES,
    );
    expect(mocks.recordWebhookSuccess).not.toHaveBeenCalled();
  });

  it('blocks a non-public target (SSRF guard) without fetching', async () => {
    mocks.isDeliverableUrl.mockResolvedValue(false);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    mocks.listActiveWebhookEndpointsForEvent.mockResolvedValue([
      { id: 'c', url: 'https://127.0.0.1/hook', secret: 's3' },
    ]);

    await dispatchAccountWebhookEvent('acct-1', 'message.received', {});

    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.recordWebhookFailure).toHaveBeenCalledWith(
      'acct-1',
      'c',
      MAX_CONSECUTIVE_FAILURES,
    );
  });

  it('does nothing when no endpoints are subscribed', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await dispatchAccountWebhookEvent('acct-1', 'message.received', {});
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.recordWebhookFailure).not.toHaveBeenCalled();
    expect(mocks.recordWebhookSuccess).not.toHaveBeenCalled();
  });
});
