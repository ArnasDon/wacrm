import { describe, expect, it, vi } from 'vitest';

import { buildHealthReport, cacheProbe } from './report';

describe('cacheProbe', () => {
  it('reuses the last result inside the window', async () => {
    let clock = 0;
    const probe = vi.fn(async () => 'ok' as const);
    const check = cacheProbe(probe, 5_000, () => clock);
    await check();
    clock = 4_999;
    await check();
    expect(probe).toHaveBeenCalledTimes(1);
    clock = 5_000;
    await check();
    expect(probe).toHaveBeenCalledTimes(2);
  });

  it('shares one probe between concurrent callers', async () => {
    let release: (status: 'ok') => void = () => {};
    const probe = vi.fn(
      () =>
        new Promise<'ok'>((resolve) => {
          release = resolve;
        }),
    );
    const check = cacheProbe(probe, 5_000, () => 0);
    const first = check();
    const second = check();
    release('ok');
    await expect(Promise.all([first, second])).resolves.toEqual(['ok', 'ok']);
    expect(probe).toHaveBeenCalledTimes(1);
  });

  it('caches an unreachable result too, so an outage is not hammered', async () => {
    const probe = vi.fn(async () => 'unreachable' as const);
    const check = cacheProbe(probe, 5_000, () => 0);
    await check();
    await check();
    expect(probe).toHaveBeenCalledTimes(1);
  });
});

describe('buildHealthReport', () => {
  it('is ok when the database is reachable', () => {
    expect(buildHealthReport('1.2.3', 'ok')).toEqual({
      status: 'ok',
      version: '1.2.3',
      checks: { database: 'ok' },
    });
  });

  it('is degraded when the database is unreachable', () => {
    expect(buildHealthReport('1.2.3', 'unreachable').status).toBe('degraded');
  });
});
