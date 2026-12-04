import { describe, expect, it } from 'vitest';

import { parseListQuery, parseSuspendBody } from './query';

const url = (qs: string) => new URL(`http://x/api/platform/accounts${qs}`);

describe('parseListQuery', () => {
  it('defaults to page 1 and no search', () => {
    expect(parseListQuery(url(''))).toEqual({ search: null, page: 1 });
  });

  it('trims search and treats blank as none', () => {
    expect(parseListQuery(url('?search=%20acme%20&page=3'))).toEqual({ search: 'acme', page: 3 });
    expect(parseListQuery(url('?search=%20%20'))).toEqual({ search: null, page: 1 });
  });

  it('clamps bad pages and long searches', () => {
    expect(parseListQuery(url('?page=0')).page).toBe(1);
    expect(parseListQuery(url('?page=-4')).page).toBe(1);
    expect(parseListQuery(url('?page=abc')).page).toBe(1);
    expect(parseListQuery(url('?page=99999999')).page).toBe(10_000);
    expect(parseListQuery(url(`?search=${'a'.repeat(300)}`)).search).toHaveLength(100);
  });
});

describe('parseSuspendBody', () => {
  it('accepts suspend with a reason', () => {
    expect(parseSuspendBody({ suspended: true, reason: '  overdue  ' })).toEqual({
      suspended: true,
      reason: 'overdue',
    });
  });

  it('drops the reason when reinstating or blank', () => {
    expect(parseSuspendBody({ suspended: false, reason: 'x' })).toEqual({ suspended: false, reason: null });
    expect(parseSuspendBody({ suspended: true, reason: '   ' })).toEqual({ suspended: true, reason: null });
    expect(parseSuspendBody({ suspended: true })).toEqual({ suspended: true, reason: null });
  });

  it('caps the reason length', () => {
    expect(parseSuspendBody({ suspended: true, reason: 'r'.repeat(900) })?.reason).toHaveLength(500);
  });

  it('rejects malformed bodies', () => {
    expect(parseSuspendBody(null)).toBeNull();
    expect(parseSuspendBody('yes')).toBeNull();
    expect(parseSuspendBody({})).toBeNull();
    expect(parseSuspendBody({ suspended: 'true' })).toBeNull();
    expect(parseSuspendBody({ suspended: true, reason: 5 })).toBeNull();
  });
});
