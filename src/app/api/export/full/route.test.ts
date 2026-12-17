import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ForbiddenError } from '@/lib/auth/account';

const mocks = vi.hoisted(() => ({
  requireRole: vi.fn(),
  supabaseAdmin: vi.fn(),
  recordAudit: vi.fn(),
}));

vi.mock('@/lib/auth/account', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/auth/account')>();
  return {
    ...actual,
    requireRole: mocks.requireRole,
  };
});

vi.mock('@/lib/audit/record', () => ({ recordAudit: mocks.recordAudit }));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: mocks.supabaseAdmin,
}));

import { GET } from './route';

// El contenido del archivo se prueba contra la base: src/lib/export/full.db.test.ts.

/**
 * Cuándo se autenticó quien llama, en segundos. Por defecto, hace un
 * momento: la exportación exige reautenticación reciente (P0-SEC-09),
 * así que un contexto sin esto describiría a alguien a quien la ruta
 * ya no dejaría pasar.
 */
let authTimestamp = () => Math.floor(Date.now() / 1000);

const context = {
  supabase: {
    auth: {
      getClaims: async () => ({
        data: { claims: { aal: 'aal2', amr: [{ method: 'totp', timestamp: authTimestamp() }] } },
        error: null,
      }),
    },
  },
  accountId: 'account-1',
  userId: 'user-owner',
  role: 'owner',
  account: { id: 'account-1', name: 'Acme' },
  factors: [{ status: 'verified' }],
};

const request = () => new Request('http://localhost/api/export/full');

beforeEach(() => {
  mocks.requireRole.mockReset();
  mocks.supabaseAdmin.mockReset();
  mocks.recordAudit.mockReset();
  authTimestamp = () => Math.floor(Date.now() / 1000);
  // El contexto es un objeto compartido por todo el archivo, y
  // `requireRole` deja ahí las claims que leyó. Sin limpiarlo, un caso
  // heredaría la sesión "recién autenticada" del anterior.
  delete (context as { assurance?: unknown }).assurance;
});

describe('GET /api/export/full', () => {
  it('rejects non-owner callers with 403', async () => {
    mocks.requireRole.mockRejectedValue(new ForbiddenError('Owner role required'));

    const response = await GET(request());
    expect(response.status).toBe(403);
    expect(mocks.requireRole).toHaveBeenCalledWith('owner');
  });

  it('aborts stream on database error during export', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.requireRole.mockResolvedValue(context);
    const query = {
      select: () => query,
      eq: () => query,
      order: () => query,
      range: async () => ({ data: [], error: null }),
      limit: async () => ({ data: null, error: new Error('Database failure mid-stream') }),
    };
    mocks.supabaseAdmin.mockReturnValue({ from: () => query });

    const response = await GET(request());
    expect(response.status).toBe(200);
    await expect(response.text()).rejects.toThrow();
  });

  it('no entrega nada si no queda constancia', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.requireRole.mockResolvedValue(context);
    mocks.recordAudit.mockRejectedValue(new Error('audit down'));
    expect((await GET(request())).status).toBe(500);
  });
});

describe('GET /api/export/full — reautenticación (P0-SEC-09)', () => {
  it('rechaza una sesión que lleva rato abierta', async () => {
    // Esta ruta entrega TODO el contenido de la cuenta en un archivo.
    // Que el owner iniciara sesión esta mañana no basta.
    mocks.requireRole.mockResolvedValue(context);
    authTimestamp = () => Math.floor(Date.now() / 1000) - 3600;

    const res = await GET(request());
    const body = (await res.json()) as { code?: string };

    expect(res.status).toBe(403);
    expect(body.code).toBe('reauth_required');
    // Lo que importa: no llegó a tocar la base para exportar nada.
    expect(mocks.supabaseAdmin).not.toHaveBeenCalled();
  });
});
