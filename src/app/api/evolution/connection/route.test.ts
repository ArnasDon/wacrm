import { beforeEach, describe, expect, it, vi } from 'vitest';

class UnauthorizedError extends Error {
  status = 401;
}
class ForbiddenError extends Error {
  status = 403;
}
let role: 'admin' | 'agent' | null = 'admin';
vi.mock('@/lib/auth/account', () => ({
  UnauthorizedError,
  ForbiddenError,
  requireRole: async () => {
    if (!role) throw new UnauthorizedError('unauthorized');
    if (role !== 'admin') throw new ForbiddenError('forbidden');
    return { supabase: {}, accountId: 'acct-1', userId: 'user-1', role };
  },
  toErrorResponse: (err: { message: string; status: number }) =>
    Response.json({ error: err.message }, { status: err.status }),
}));

const service = {
  getEvolutionConnection: vi.fn(),
  startEvolutionConnection: vi.fn(),
  reconnectEvolution: vi.fn(),
  restartEvolution: vi.fn(),
  disconnectEvolution: vi.fn(),
};
vi.mock('@/lib/whatsapp/evolution/connection', async (orig) => ({
  ...(await orig<typeof import('@/lib/whatsapp/evolution/connection')>()),
  getEvolutionConnection: (...a: unknown[]) =>
    service.getEvolutionConnection(...a),
  startEvolutionConnection: (...a: unknown[]) =>
    service.startEvolutionConnection(...a),
  reconnectEvolution: (...a: unknown[]) => service.reconnectEvolution(...a),
  restartEvolution: (...a: unknown[]) => service.restartEvolution(...a),
  disconnectEvolution: (...a: unknown[]) => service.disconnectEvolution(...a),
}));
vi.mock('@/lib/whatsapp/evolution/client', () => ({
  evolutionClientFromEnv: () => ({}),
}));

const { EvolutionConnectionError } =
  await import('@/lib/whatsapp/evolution/connection');
const { GET, POST, PUT, PATCH, DELETE } = await import('./route');

beforeEach(() => {
  role = 'admin';
  Object.values(service).forEach((f) => f.mockReset());
  delete process.env.EVOLUTION_WEBHOOK_BASE_URL;
});

const post = () =>
  POST(
    new Request('https://crm.example.com/api/evolution/connection', {
      method: 'POST',
    })
  );

describe('/api/evolution/connection', () => {
  it('is admin-only', async () => {
    role = 'agent';
    expect((await GET()).status).toBe(403);
    expect((await post()).status).toBe(403);
    expect((await PUT()).status).toBe(403);
    expect((await PATCH()).status).toBe(403);
    expect((await DELETE()).status).toBe(403);
    role = null;
    expect((await GET()).status).toBe(401);
    expect(service.getEvolutionConnection).not.toHaveBeenCalled();
    expect(service.reconnectEvolution).not.toHaveBeenCalled();
  });

  it("scopes every call to the caller's account", async () => {
    service.getEvolutionConnection.mockResolvedValue({ available: false });
    await GET();
    expect(service.getEvolutionConnection.mock.calls[0][0]).toMatchObject({
      accountId: 'acct-1',
    });
    const reconnectView = { available: true, state: 'connecting' };
    service.reconnectEvolution.mockResolvedValue(reconnectView);
    const reconnect = await PATCH();
    expect(reconnect.headers.get('cache-control')).toBe('no-store');
    expect(await reconnect.json()).toEqual(reconnectView);
    expect(service.reconnectEvolution).toHaveBeenCalledWith(
      expect.objectContaining({ accountId: 'acct-1' })
    );
    const restartView = { available: true, state: 'open' };
    service.restartEvolution.mockResolvedValue(restartView);
    expect(await (await PUT()).json()).toEqual(restartView);
    expect(service.restartEvolution).toHaveBeenCalledWith(
      expect.objectContaining({ accountId: 'acct-1' })
    );
    service.disconnectEvolution.mockResolvedValue(undefined);
    expect((await DELETE()).status).toBe(200);
    expect(service.disconnectEvolution.mock.calls[0][0]).toMatchObject({
      accountId: 'acct-1',
    });
  });

  it('builds the webhook URL from the request origin or the override', async () => {
    service.startEvolutionConnection.mockResolvedValue({
      available: true,
      state: 'connecting',
    });
    await post();
    const { webhookUrlFor, userId } =
      service.startEvolutionConnection.mock.calls[0][0];
    expect(userId).toBe('user-1');
    expect(webhookUrlFor('wacrm-x')).toBe(
      'https://crm.example.com/api/evolution/webhook/wacrm-x'
    );

    process.env.EVOLUTION_WEBHOOK_BASE_URL = 'http://wacrm:3000/';
    await post();
    expect(
      service.startEvolutionConnection.mock.calls[1][0].webhookUrlFor('wacrm-x')
    ).toBe('http://wacrm:3000/api/evolution/webhook/wacrm-x');
  });

  it('maps service errors to stable codes without internals', async () => {
    service.startEvolutionConnection.mockRejectedValueOnce(
      new EvolutionConnectionError('meta_connected')
    );
    let res = await post();
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'meta_connected' });

    service.startEvolutionConnection.mockRejectedValueOnce(
      new EvolutionConnectionError('not_configured')
    );
    expect((await post()).status).toBe(503);

    service.startEvolutionConnection.mockRejectedValueOnce(
      new Error('secret internals')
    );
    res = await post();
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: 'evolution_unavailable' });
  });
});
