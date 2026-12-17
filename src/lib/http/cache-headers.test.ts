import { unstable_getResponseFromNextConfig } from 'next/experimental/testing/server';
import { describe, expect, it } from 'vitest';
import nextConfig from '../../../next.config';

const cacheControl = async (path: string) =>
  (
    await unstable_getResponseFromNextConfig({ url: `https://app.test${path}`, nextConfig })
  ).headers.get('cache-control');

describe('what a shared cache may keep', () => {
  // Both answers depend on the moment: a link counts each visit and can
  // change its destination; an invitation can be used or expire.
  it.each(['/l/promo', '/join/token-123'])('never stores %s (SEC-005)', async (path) => {
    expect(await cacheControl(path)).toBe('private, no-store');
  });

  it('keeps the rest of the rules', async () => {
    expect(await cacheControl('/login')).toContain('s-maxage=300');
    expect(await cacheControl('/inbox')).toBe('private, no-store');
    expect(await cacheControl('/api/contacts')).toBe('no-store');
  });
});
