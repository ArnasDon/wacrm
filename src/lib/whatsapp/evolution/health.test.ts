import { createClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { hasEvolutionInboundSilence } from './health';

const NOW = Date.parse('2026-12-01T21:00:00Z');
const CUTOFF = '2026-12-01T15:00:00.000Z';

function database({
  connected = true,
  recentReply = true,
  recentInbound = false,
} = {}) {
  const fetch = vi.fn(async (input: string | URL | Request) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.pathname.endsWith('/whatsapp_config')) {
      expect(Object.fromEntries(url.searchParams)).toEqual({
        select: 'id',
        account_id: 'eq.acct-1',
        provider: 'eq.evolution',
        status: 'eq.connected',
        connected_at: `lte.${CUTOFF}`,
        limit: '1',
      });
      return Response.json(connected ? [{ id: 'config' }] : []);
    }
    expect(url.pathname).toBe('/rest/v1/conversations');
    expect(url.searchParams.get('account_id')).toBe('eq.acct-1');
    expect(url.searchParams.get('limit')).toBe('1');
    const field = url.searchParams.has('last_inbound_at')
      ? 'last_inbound_at'
      : 'last_reply_at';
    expect(url.searchParams.get(field)).toBe(`gte.${CUTOFF}`);
    const exists = field === 'last_inbound_at' ? recentInbound : recentReply;
    return Response.json(exists ? [{ id: 'conversation' }] : []);
  });
  const client = createClient('https://example.supabase.co', 'test-key', {
    global: { fetch },
  });
  return { client, fetch };
}

describe('hasEvolutionInboundSilence', () => {
  it('warns when an established connection sent messages but received none', async () => {
    const { client } = database();
    await expect(
      hasEvolutionInboundSilence(client, 'acct-1', NOW)
    ).resolves.toBe(true);
  });

  it('does not warn for inactive accounts or recent incoming messages', async () => {
    for (const options of [{ recentReply: false }, { recentInbound: true }]) {
      const { client } = database(options);
      await expect(
        hasEvolutionInboundSilence(client, 'acct-1', NOW)
      ).resolves.toBe(false);
    }
  });

  it('skips conversation queries without a qualifying Evolution connection', async () => {
    const { client, fetch } = database({ connected: false });
    await expect(
      hasEvolutionInboundSilence(client, 'acct-1', NOW)
    ).resolves.toBe(false);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
