import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

vi.mock('@/lib/whatsapp/encryption', () => ({
  encrypt: (v: string) => `enc:${v}`,
  decrypt: (v: string) => v.replace(/^enc:/, ''),
}));

const {
  EvolutionConnectionError,
  applyEvolutionConnectionState,
  disconnectEvolution,
  getEvolutionConnection,
  reconnectEvolution,
  restartEvolution,
  startEvolutionConnection,
} = await import('./connection');
const { EvolutionApiError } = await import('./client');

const ACCOUNT = '3F2504E0-4F89-11D3-9A0C-0305E82C3301';
const INSTANCE = 'wacrm-3f2504e04f8911d39a0c0305e82c3301';
const QR = { base64: 'data:x', code: '2@x', pairingCode: null, count: 1 };

type Row = Record<string, unknown>;

/** In-memory whatsapp_config with the query shapes connection.ts uses. */
function fakeDb(initial: Row[] = []) {
  const rows = initial.map((r) => ({ ...r }));
  let insertError: { code?: string; message: string } | null = null;
  const matches = (r: Row, filters: Array<[string, unknown]>) =>
    filters.every(([k, v]) => r[k] === v);
  const db = {
    rows,
    failNextInsert(err: { code?: string; message: string }) {
      insertError = err;
    },
    from() {
      const filters: Array<[string, unknown]> = [];
      let op: 'select' | 'update' | 'delete' = 'select';
      let patch: Row = {};
      const q = {
        select: () => q,
        eq: (k: string, v: unknown) => {
          filters.push([k, v]);
          return q;
        },
        maybeSingle: async () => ({
          data: rows.find((r) => matches(r, filters)) ?? null,
          error: null,
        }),
        update: (p: Row) => {
          op = 'update';
          patch = p;
          return q;
        },
        delete: () => {
          op = 'delete';
          return q;
        },
        insert: async (row: Row) => {
          if (insertError) {
            const error = insertError;
            insertError = null;
            return { error };
          }
          rows.push({ ...row });
          return { error: null };
        },
        then: (resolve: (v: { error: null }) => void) => {
          if (op === 'update') {
            rows
              .filter((r) => matches(r, filters))
              .forEach((r) => Object.assign(r, patch));
          } else if (op === 'delete') {
            for (let i = rows.length - 1; i >= 0; i--) {
              if (matches(rows[i], filters)) rows.splice(i, 1);
            }
          }
          resolve({ error: null });
        },
      };
      return q;
    },
  };
  return db as typeof db & SupabaseClient;
}

function fakeClient() {
  return {
    createInstance: vi.fn().mockResolvedValue({
      instanceName: INSTANCE,
      instanceId: 'i1',
      token: 'INSTANCE-KEY',
      state: 'connecting',
      qr: QR,
    }),
    fetchInstance: vi.fn().mockResolvedValue({
      state: 'connecting',
      phoneNumber: null,
      profileName: null,
    }),
    connect: vi.fn().mockResolvedValue({ state: 'connecting', qr: QR }),
    connectionState: vi.fn().mockResolvedValue('close'),
    logout: vi.fn().mockResolvedValue(undefined),
    restart: vi.fn().mockResolvedValue(undefined),
    deleteInstance: vi.fn().mockResolvedValue(undefined),
  };
}

const evoRow = (over: Row = {}): Row => ({
  account_id: ACCOUNT,
  provider: 'evolution',
  evolution_instance: INSTANCE,
  access_token: 'enc:INSTANCE-KEY',
  status: 'disconnected',
  ...over,
});

describe('restartEvolution', () => {
  it('reopens an open session with the instance key, without a QR code', async () => {
    client.fetchInstance.mockResolvedValue({
      state: 'open',
      phoneNumber: '5511999990000',
      profileName: null,
    });
    const config = evoRow({ status: 'connected' });
    const db = fakeDb([config]);
    expect(await restartEvolution(deps(db))).toMatchObject({
      provider: 'evolution',
      state: 'open',
    });
    expect(client.restart).toHaveBeenCalledWith(INSTANCE, 'INSTANCE-KEY');
    expect(client.logout).not.toHaveBeenCalled();
    expect(client.connect).not.toHaveBeenCalled();
    expect(db.rows[0].status).toBe('connected');
  });

  it('leaves a lost or pairing session to the QR code flow', async () => {
    client.fetchInstance.mockResolvedValue({ state: 'close' });
    await restartEvolution(deps(fakeDb([evoRow()])));
    expect(client.restart).not.toHaveBeenCalled();
  });

  it('refuses a missing instance and a Meta connection', async () => {
    client.fetchInstance.mockResolvedValue(null);
    await expect(restartEvolution(deps(fakeDb([evoRow()])))).rejects.toMatchObject({
      code: 'instance_missing',
    });
    await expect(
      restartEvolution(deps(fakeDb([{ account_id: ACCOUNT, provider: 'meta' }])))
    ).rejects.toMatchObject({ code: 'not_evolution' });
    expect(client.restart).not.toHaveBeenCalled();
  });
});

describe('reconnectEvolution', () => {
  it('logs out and pairs again without replacing the instance or its keys', async () => {
    client.fetchInstance.mockResolvedValue({
      state: 'open',
      phoneNumber: '5511999990000',
      profileName: null,
    });
    const config = evoRow({
      status: 'connected',
      connected_at: '2026-11-30T12:00:00.000Z',
      evolution_webhook_secret: 'enc:existing-secret',
    });
    const db = fakeDb([config]);

    expect(await reconnectEvolution(deps(db))).toMatchObject({
      provider: 'evolution',
      state: 'connecting',
      qr: QR,
    });
    expect(client.logout).toHaveBeenCalledWith(INSTANCE, 'INSTANCE-KEY');
    expect(client.logout).toHaveBeenCalledBefore(client.connect);
    expect(client.connect).toHaveBeenCalledWith(INSTANCE, 'INSTANCE-KEY');
    expect(client.deleteInstance).not.toHaveBeenCalled();
    expect(client.createInstance).not.toHaveBeenCalled();
    expect(db.rows).toEqual([
      { ...config, status: 'disconnected', connected_at: null },
    ]);
  });

  it('resumes an existing pairing without logging out again', async () => {
    expect(await reconnectEvolution(deps(fakeDb([evoRow()])))).toMatchObject({
      state: 'connecting',
      qr: QR,
    });
    expect(client.logout).not.toHaveBeenCalled();
  });

  it('can recover if Evolution reports an error after closing the session', async () => {
    client.fetchInstance.mockResolvedValue({ state: 'open' });
    client.logout.mockRejectedValue(
      new EvolutionApiError({
        status: 500,
        endpoint: '/instance/logout',
        message: 'Logout failed',
      })
    );
    const db = fakeDb([evoRow({ status: 'connected' })]);
    expect(await reconnectEvolution(deps(db))).toMatchObject({ qr: QR });
    expect(client.connectionState).toHaveBeenCalledWith(
      INSTANCE,
      'INSTANCE-KEY'
    );
    expect(db.rows[0].status).toBe('disconnected');
  });

  it('leaves a still-open connection alone if logout fails', async () => {
    client.fetchInstance.mockResolvedValue({ state: 'open' });
    client.connectionState.mockResolvedValue('open');
    const error = new EvolutionApiError({
      status: 500,
      endpoint: '/instance/logout',
      message: 'Logout failed',
    });
    client.logout.mockRejectedValue(error);
    const db = fakeDb([evoRow({ status: 'connected' })]);
    await expect(reconnectEvolution(deps(db))).rejects.toBe(error);
    expect(client.connect).not.toHaveBeenCalled();
    expect(db.rows[0].status).toBe('connected');
  });

  it('does not replace a missing Evolution instance or touch a Meta connection', async () => {
    client.fetchInstance.mockResolvedValue(null);
    await expect(reconnectEvolution(deps(fakeDb([evoRow()])))).rejects.toThrow(
      'instance_missing'
    );
    await expect(
      reconnectEvolution(
        deps(fakeDb([{ account_id: ACCOUNT, provider: 'meta' }]))
      )
    ).rejects.toThrow('not_evolution');
    expect(client.createInstance).not.toHaveBeenCalled();
    expect(client.logout).not.toHaveBeenCalled();
  });
});

let client: ReturnType<typeof fakeClient>;
beforeEach(() => {
  client = fakeClient();
});

const deps = (db: SupabaseClient) => ({
  db,
  client: client as never,
  accountId: ACCOUNT,
});

describe('getEvolutionConnection', () => {
  it('reports unavailable without an Evolution server', async () => {
    expect(
      await getEvolutionConnection({
        db: fakeDb(),
        client: null,
        accountId: ACCOUNT,
      })
    ).toEqual({
      available: false,
    });
  });

  it('reports none, meta, and the QR while pairing', async () => {
    expect(await getEvolutionConnection(deps(fakeDb()))).toMatchObject({
      state: 'none',
      provider: null,
    });
    expect(
      await getEvolutionConnection(
        deps(fakeDb([{ account_id: ACCOUNT, provider: 'meta' }]))
      )
    ).toEqual({ available: true, provider: 'meta' });
    const view = await getEvolutionConnection(deps(fakeDb([evoRow()])));
    expect(view).toMatchObject({
      provider: 'evolution',
      state: 'connecting',
      qr: QR,
    });
    expect(client.connect).toHaveBeenCalledWith(INSTANCE, 'INSTANCE-KEY');
  });

  it('marks the account connected when the phone is linked', async () => {
    client.fetchInstance.mockResolvedValue({
      state: 'open',
      phoneNumber: '5511999990000',
      profileName: 'Loja',
    });
    const db = fakeDb([evoRow()]);
    expect(await getEvolutionConnection(deps(db))).toMatchObject({
      state: 'open',
      phoneNumber: '5511999990000',
      profileName: 'Loja',
    });
    expect(db.rows[0].status).toBe('connected');
    expect(db.rows[0].connected_at).toBeTruthy();
    expect(client.connect).not.toHaveBeenCalled();
  });

  it('reports close when the instance disappeared', async () => {
    client.fetchInstance.mockResolvedValue(null);
    const db = fakeDb([evoRow({ status: 'connected' })]);
    expect(await getEvolutionConnection(deps(db))).toMatchObject({
      state: 'close',
    });
    expect(db.rows[0].status).toBe('disconnected');
  });
});

describe('startEvolutionConnection', () => {
  const start = (db: SupabaseClient) =>
    startEvolutionConnection({
      ...deps(db),
      userId: 'user-1',
      webhookUrlFor: (i) =>
        `https://crm.example.com/api/evolution/webhook/${i}`,
    });

  it('creates the instance, saves encrypted keys and returns the QR', async () => {
    const db = fakeDb();
    const view = await start(db);
    expect(view).toMatchObject({
      provider: 'evolution',
      state: 'connecting',
      qr: QR,
    });

    const call = client.createInstance.mock.calls[0][0];
    expect(call.instanceName).toBe(INSTANCE);
    expect(call.webhook.url).toBe(
      `https://crm.example.com/api/evolution/webhook/${INSTANCE}`
    );
    expect(call.webhook.secret).toMatch(/^[0-9a-f]{64}$/);

    expect(db.rows).toEqual([
      {
        account_id: ACCOUNT,
        user_id: 'user-1',
        provider: 'evolution',
        evolution_instance: INSTANCE,
        phone_number_id: `evo:${INSTANCE}`,
        access_token: 'enc:INSTANCE-KEY',
        evolution_webhook_secret: `enc:${call.webhook.secret}`,
        status: 'disconnected',
      },
    ]);
  });

  it('uses a different secret each time', async () => {
    await start(fakeDb());
    await start(fakeDb());
    const [a, b] = client.createInstance.mock.calls.map(
      (c) => c[0].webhook.secret
    );
    expect(a).not.toBe(b);
  });

  it('refuses when the account uses Meta', async () => {
    await expect(
      start(fakeDb([{ account_id: ACCOUNT, provider: 'meta' }]))
    ).rejects.toEqual(new EvolutionConnectionError('meta_connected'));
    expect(client.createInstance).not.toHaveBeenCalled();
  });

  it('resumes pairing instead of creating a second instance', async () => {
    const view = await start(fakeDb([evoRow()]));
    expect(view).toMatchObject({ state: 'connecting' });
    expect(client.createInstance).not.toHaveBeenCalled();
  });

  it('replaces a leftover instance with the same name', async () => {
    client.createInstance.mockRejectedValueOnce(
      new EvolutionApiError({
        message: `This name "${INSTANCE}" is already in use.`,
        status: 403,
        endpoint: '/instance/create',
      })
    );
    await start(fakeDb());
    expect(client.deleteInstance).toHaveBeenCalledWith(INSTANCE);
    expect(client.createInstance).toHaveBeenCalledTimes(2);
  });

  it('rolls the instance back when saving fails', async () => {
    const db = fakeDb();
    db.failNextInsert({ message: 'boom' });
    await expect(start(db)).rejects.toThrow('Could not save');
    expect(client.deleteInstance).toHaveBeenCalledWith(INSTANCE);
  });

  it('keeps the instance when a concurrent request saved first', async () => {
    const db = fakeDb();
    db.failNextInsert({ code: '23505', message: 'duplicate' });
    await start(db);
    expect(client.deleteInstance).not.toHaveBeenCalled();
  });

  it('needs an Evolution server', async () => {
    await expect(
      startEvolutionConnection({
        db: fakeDb(),
        client: null,
        accountId: ACCOUNT,
        userId: 'u',
        webhookUrlFor: () => '',
      })
    ).rejects.toEqual(new EvolutionConnectionError('not_configured'));
  });
});

describe('disconnectEvolution', () => {
  it('logs out, deletes the instance and the row', async () => {
    const db = fakeDb([evoRow({ status: 'connected' })]);
    await disconnectEvolution(deps(db));
    expect(client.logout).toHaveBeenCalledWith(INSTANCE, 'INSTANCE-KEY');
    expect(client.deleteInstance).toHaveBeenCalledWith(INSTANCE);
    expect(db.rows).toEqual([]);
  });

  it('still deletes when logout fails', async () => {
    client.logout.mockRejectedValue(new Error('not connected'));
    const db = fakeDb([evoRow()]);
    await disconnectEvolution(deps(db));
    expect(db.rows).toEqual([]);
  });

  it('never touches a Meta connection', async () => {
    const db = fakeDb([{ account_id: ACCOUNT, provider: 'meta' }]);
    await expect(disconnectEvolution(deps(db))).rejects.toEqual(
      new EvolutionConnectionError('not_evolution')
    );
    expect(db.rows).toHaveLength(1);
  });
});

describe('applyEvolutionConnectionState', () => {
  it('updates only the matching Evolution row', async () => {
    const db = fakeDb([
      evoRow(),
      evoRow({ account_id: 'other', evolution_instance: 'wacrm-other' }),
    ]);
    await applyEvolutionConnectionState(db, INSTANCE, 'open');
    expect(db.rows.map((r) => r.status)).toEqual(['connected', 'disconnected']);
    await applyEvolutionConnectionState(db, INSTANCE, 'connecting');
    expect(db.rows[0].status).toBe('connected');
    await applyEvolutionConnectionState(db, INSTANCE, 'close');
    expect(db.rows[0].status).toBe('disconnected');
  });
});
