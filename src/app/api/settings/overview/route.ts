import { NextResponse } from 'next/server';
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account';
import { getSettingsOverviewCounts } from '@/lib/db/repositories/dashboard.repo';

export async function GET() {
  try {
    const ctx = await getCurrentAccount();
    const counts = await getSettingsOverviewCounts(ctx.accountId);
    return NextResponse.json(counts);
  } catch (err) {
    return toErrorResponse(err);
  }
}
