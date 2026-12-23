import { NextResponse } from 'next/server';

import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account';
import { canManageMembers } from '@/lib/auth/roles';
import { listAccountMembers } from '@/lib/db/repositories/account.repo';

export async function GET() {
  try {
    const ctx = await getCurrentAccount();
    const members = await listAccountMembers(ctx.accountId, canManageMembers(ctx.role));
    return NextResponse.json({ members });
  } catch (err) {
    return toErrorResponse(err);
  }
}
