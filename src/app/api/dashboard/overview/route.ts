import { NextResponse } from 'next/server';
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account';
import {
  getDashboardOverview,
  type DashboardRangeDays,
} from '@/lib/db/repositories/dashboard.repo';

const VALID_DAYS = new Set<DashboardRangeDays>([1, 7, 30, 90]);

export async function GET(request: Request) {
  try {
    const ctx = await getCurrentAccount();
    const { searchParams } = new URL(request.url);
    const rawDays = Number(searchParams.get('days') ?? 7);
    const days: DashboardRangeDays = VALID_DAYS.has(rawDays as DashboardRangeDays)
      ? (rawDays as DashboardRangeDays)
      : 7;
    const tz = searchParams.get('tz')?.trim() || 'UTC';
    const overview = await getDashboardOverview(ctx.accountId, days, tz);
    return NextResponse.json({ overview });
  } catch (err) {
    return toErrorResponse(err);
  }
}
