import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let link: Record<string, unknown> | null = null;
const rpc = vi.fn(async () => ({ error: null }));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => {
    const query = {
      select: () => query,
      eq: () => query,
      maybeSingle: async () => ({ data: link, error: null }),
    };
    return { from: () => query, rpc };
  },
}));

import { RATE_LIMITS } from '@/lib/rate-limit';
import { GET } from './route';

const visit = (forwarded: string) =>
  GET(
    new Request('http://localhost:3000/l/promo', {
      headers: { 'x-forwarded-host': 'crm.example', 'x-forwarded-proto': 'https', 'x-forwarded-for': forwarded },
    }),
    { params: Promise.resolve({ slug: 'promo' }) },
  );

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', '');
  link = { id: 'l1', whatsapp_number: '+51 999 888 777', message_template: 'Hola' };
});
afterEach(() => vi.unstubAllEnvs());

describe('GET /l/[slug]', () => {
  it('sends an unknown link to this installation (LIC-002)', async () => {
    link = null;
    const response = await visit('198.51.100.1');
    expect(response.status).toBe(302);
    expect(new URL(response.headers.get('location')!).origin).toBe('https://crm.example');
  });

  it('limits a visitor whatever it declares about itself (SEC-005)', async () => {
    const destinations = [];
    for (let i = 0; i <= RATE_LIMITS.trackedLinkRedirect.limit; i++) {
      const response = await visit(`10.0.0.${i}, 198.51.100.2`);
      destinations.push(new URL(response.headers.get('location')!).hostname);
    }
    expect(destinations.at(-2)).toBe('wa.me');
    expect(destinations.at(-1)).toBe('crm.example');
    // Another visitor is not affected.
    const other = await visit('198.51.100.3');
    expect(new URL(other.headers.get('location')!).hostname).toBe('wa.me');
  });
});
