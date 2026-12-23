import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  status: 'ok' as 'ok' | 'unreachable',
}));

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  connection: async () => {},
}));

vi.mock('@/lib/db/repositories/platform.repo', () => ({
  probeMongoDatabase: vi.fn(async () => db.status),
}));

async function callHealth() {
  vi.resetModules();
  const { GET } = await import('./route');
  return GET();
}

beforeEach(() => {
  db.status = 'ok';
});

describe('GET /api/health', () => {
  it('returns 200 with the version when MongoDB answers', async () => {
    const res = await callHealth();
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = await res.json();
    expect(body).toEqual({
      status: 'ok',
      version: expect.stringMatching(/^\d+\.\d+\.\d+/),
      checks: { database: 'ok' },
    });
  });

  it('returns 503 when MongoDB is unreachable', async () => {
    db.status = 'unreachable';
    const res = await callHealth();
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.status).toBe('degraded');
    expect(body.checks).toEqual({ database: 'unreachable' });
  });

  it('never echoes internal database error details', async () => {
    db.status = 'unreachable';
    const res = await callHealth();
    expect(res.status).toBe(503);
    const text = await res.text();
    expect(Object.keys(JSON.parse(text)).sort()).toEqual(['checks', 'status', 'version']);
  });
});
