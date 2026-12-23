import { NextResponse } from 'next/server';
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account';
import { getDashboardActivityFeed } from '@/lib/db/repositories/dashboard.repo';

export async function GET(request: Request) {
  try {
    const ctx = await getCurrentAccount();
    const rawLimit = Number(new URL(request.url).searchParams.get('limit') ?? 50);
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 100) : 50;
    const feed = await getDashboardActivityFeed(ctx.accountId, limit);
    return NextResponse.json(feed);
  } catch (err) {
    return toErrorResponse(err);
  }
}
