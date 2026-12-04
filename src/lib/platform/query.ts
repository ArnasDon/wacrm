/** Pure request parsing for the /api/platform routes. */

import { OVERVIEW_RANGES, SUSPEND_REASON_MAX } from './types';

/** Parse ?search=&page= (1-based) into RPC arguments. */
export function parseListQuery(url: URL): { search: string | null; page: number } {
  const raw = url.searchParams.get('search')?.trim() ?? '';
  const search = raw ? raw.slice(0, 100) : null;
  const n = Number.parseInt(url.searchParams.get('page') ?? '1', 10);
  const page = Number.isFinite(n) && n >= 1 ? Math.min(n, 10_000) : 1;
  return { search, page };
}

/** Validate a PATCH body: { suspended: boolean, reason?: string }. */
export function parseSuspendBody(
  body: unknown,
): { suspended: boolean; reason: string | null } | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as Record<string, unknown>;
  if (typeof b.suspended !== 'boolean') return null;
  if (b.reason !== undefined && b.reason !== null && typeof b.reason !== 'string') return null;
  const reason = typeof b.reason === 'string' ? b.reason.trim().slice(0, SUSPEND_REASON_MAX) : '';
  return { suspended: b.suspended, reason: b.suspended && reason ? reason : null };
}

/** ?days= for the overview: one of OVERVIEW_RANGES, default 30. */
export function parseOverviewDays(raw: string | null): number {
  const n = Number.parseInt(raw ?? '', 10);
  return (OVERVIEW_RANGES as readonly number[]).includes(n) ? n : 30;
}
