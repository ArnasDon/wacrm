import { afterEach, describe, expect, it, vi } from 'vitest';
import { getClientIp } from './client-ip';

const from = (forwarded?: string, extra: Record<string, string> = {}) =>
  getClientIp(
    new Request('https://app.test/', {
      headers: { ...(forwarded === undefined ? {} : { 'x-forwarded-for': forwarded }), ...extra },
    }),
  );

afterEach(() => vi.unstubAllEnvs());

describe('getClientIp (SEC-005)', () => {
  it('reads the address the proxy in front of the app saw', () => {
    expect(from('198.51.100.4')).toBe('198.51.100.4');
    expect(from('2001:db8::7')).toBe('2001:db8::7');
  });

  it('does not change with what the client declares about itself', () => {
    const seen = ['10.0.0.1', '10.0.0.2', 'x', ''].map((own) => from(`${own}, 198.51.100.4`));
    expect(new Set(seen)).toEqual(new Set(['198.51.100.4']));
    expect(from('198.51.100.4', { 'x-real-ip': '10.0.0.9' })).toBe('198.51.100.4');
  });

  it('counts one hop per trusted proxy', () => {
    vi.stubEnv('TRUSTED_PROXY_HOPS', '2');
    expect(from('10.0.0.1, 198.51.100.4, 172.16.0.2')).toBe('198.51.100.4');
    // Fewer hops than expected: it did not come through all of them.
    expect(from('198.51.100.4')).toBe('unknown');
  });

  it('trusts no header when there is no proxy', () => {
    vi.stubEnv('TRUSTED_PROXY_HOPS', '0');
    expect(from('198.51.100.4')).toBe('unknown');
  });

  it.each(['', 'dos', '-1', '1.5'])('uses one hop when the setting is %j', (value) => {
    vi.stubEnv('TRUSTED_PROXY_HOPS', value);
    expect(from('10.0.0.1, 198.51.100.4')).toBe('198.51.100.4');
  });

  it('shares one key between requests without a usable address', () => {
    expect(from()).toBe('unknown');
    expect(from('no-es-una-ip')).toBe('unknown');
    expect(from(undefined, { 'x-real-ip': '10.0.0.9' })).toBe('unknown');
  });
});
