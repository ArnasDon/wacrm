import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ForbiddenError } from '@/lib/auth/account';

const mocks = vi.hoisted(() => ({
  requirePermission: vi.fn(),
  supabaseAdmin: vi.fn(),
  recordAudit: vi.fn(),
}));

vi.mock('@/lib/auth/permissions-server', () => ({
  assertAccountPermission: vi.fn(),
  requirePermission: mocks.requirePermission,
}));

vi.mock('@/lib/audit/record', () => ({ recordAudit: mocks.recordAudit }));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: mocks.supabaseAdmin,
}));

import { GET } from './route';

beforeEach(() => {
  mocks.requirePermission.mockReset();
  mocks.supabaseAdmin.mockReset();
});

// El contenido del archivo se prueba contra la base: src/lib/export/full.db.test.ts.
describe('GET /api/contacts/export', () => {
  it('rejects callers without the permission with 403', async () => {
    mocks.requirePermission.mockRejectedValue(new ForbiddenError('Insufficient workspace permissions'));

    const response = await GET();
    expect(response.status).toBe(403);
    expect(mocks.requirePermission).toHaveBeenCalledWith('contacts.export');
    expect(mocks.supabaseAdmin).not.toHaveBeenCalled();
  });
});
