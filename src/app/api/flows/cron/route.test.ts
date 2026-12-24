import { beforeEach, describe, expect, it, vi } from 'vitest';

const HOUR = 60 * 60 * 1000;

const h = vi.hoisted(() => ({
  listTimedOutFlowRuns: vi.fn(),
  markFlowRunTimedOut: vi.fn(),
}));

vi.mock('@/lib/db/repositories/flow.repo', () => ({
  listTimedOutFlowRuns: h.listTimedOutFlowRuns,
  markFlowRunTimedOut: h.markFlowRunTimedOut,
}));

import { GET } from './route';

function call() {
  return GET(
    new Request('http://localhost/api/flows/cron', {
      headers: { 'x-cron-secret': 'cron-secret' },
    }),
  );
}

function runs(count: number, ageHours: number, flowId = 'flow-1') {
  return Array.from({ length: count }, (_, i) => ({
    id: `${flowId}-run-${ageHours}-${i}`,
    accountId: 'acc-1',
    lastAdvancedAt: new Date(Date.now() - ageHours * HOUR - i * 1000),
    fallbackPolicy: { on_timeout_hours: flowId === 'flow-2' ? 1 : 24 },
  }));
}

beforeEach(() => {
  process.env.AUTOMATION_CRON_SECRET = 'cron-secret';
  vi.clearAllMocks();
  h.markFlowRunTimedOut.mockResolvedValue(true);
});

describe('GET /api/flows/cron', () => {
  it('asks the database only for runs already past their timeout', async () => {
    h.listTimedOutFlowRuns.mockResolvedValueOnce([
      ...runs(1, 2, 'flow-2'),
      ...runs(1, 30, 'flow-1'),
    ]);
    const res = await call();
    expect(await res.json()).toEqual({ swept: 2 });
    expect(h.listTimedOutFlowRuns).toHaveBeenCalledWith(expect.any(Date), 500);
    expect(h.markFlowRunTimedOut).toHaveBeenCalledTimes(2);
  });

  it('pages past the first batch instead of stopping at one response', async () => {
    h.listTimedOutFlowRuns
      .mockResolvedValueOnce(runs(500, 30))
      .mockResolvedValueOnce(runs(500, 30))
      .mockResolvedValueOnce(runs(200, 30));
    const res = await call();
    expect(await res.json()).toEqual({ swept: 1200 });
    expect(h.listTimedOutFlowRuns).toHaveBeenCalledTimes(3);
    expect(h.markFlowRunTimedOut).toHaveBeenCalledTimes(1200);
  });

  it('reports a failed scan', async () => {
    h.listTimedOutFlowRuns.mockRejectedValueOnce(new Error('db unavailable'));
    await expect(call()).rejects.toThrow('db unavailable');
  });
});
