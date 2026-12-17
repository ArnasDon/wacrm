import { NextResponse } from 'next/server';

import { isUuid } from '@/lib/api/v1/request';
import { withRoute } from '@/lib/auth/guard';
import { log } from '@/lib/observability/log';
import { supabaseAdmin } from '@/lib/supabase/admin';
import {
  DEFAULT_OPT_OUT_KEYWORDS,
  normalizeKeyword,
  readOptOutKeywords,
  setOptOut,
} from '@/lib/whatsapp/broadcast-core-opt-out';

const failed = (accountId: string, error: unknown) => {
  log.error('opt_out.failed', { accountId, error });
  return NextResponse.json({ error: 'Could not be saved. Try again.' }, { status: 500 });
};

/** The words that end a customer's campaigns. */
export const GET = withRoute({ minRole: 'viewer' }, async ({ accountId }) => {
  try {
    return NextResponse.json({
      keywords: await readOptOutKeywords(accountId),
      defaults: DEFAULT_OPT_OUT_KEYWORDS,
    });
  } catch (error) {
    return failed(accountId, error);
  }
});

/** `{ keywords: string[] | null }`; null goes back to the default ones. */
export const PUT = withRoute({ minRole: 'admin' }, async ({ accountId }, request) => {
  const body = await request.json().catch(() => null);
  let keywords: string[] | null = null;
  if (body?.keywords !== null) {
    if (!Array.isArray(body?.keywords)) {
      return NextResponse.json({ error: '`keywords` must be a list or null' }, { status: 400 });
    }
    const words = new Map<string, string>();
    for (const word of body.keywords as unknown[]) {
      const key = typeof word === 'string' ? normalizeKeyword(word) : '';
      if (key && key.length <= 60 && !words.has(key)) words.set(key, (word as string).trim());
    }
    keywords = [...words.values()].slice(0, 30);
  }
  const { error } = await supabaseAdmin()
    .from('broadcast_settings')
    .upsert({ account_id: accountId, opt_out_keywords: keywords, updated_at: new Date().toISOString() });
  if (error) return failed(accountId, error);
  return NextResponse.json({ keywords: keywords ?? DEFAULT_OPT_OUT_KEYWORDS });
});

/** `{ contact_id, opted_out }`, by someone of the team. */
export const POST = withRoute(
  { minRole: 'agent', permissions: ['contacts.write'] },
  async ({ accountId, userId }, request) => {
    const body = await request.json().catch(() => null);
    if (typeof body?.contact_id !== 'string' || !isUuid(body.contact_id) || typeof body.opted_out !== 'boolean') {
      return NextResponse.json({ error: '`contact_id` and `opted_out` are required' }, { status: 400 });
    }
    try {
      await setOptOut(accountId, body.contact_id, body.opted_out, { source: 'manual', userId });
      return NextResponse.json({ success: true, opted_out: body.opted_out });
    } catch (error) {
      if ((error as { code?: string }).code === 'P0002') {
        return NextResponse.json({ error: 'Contact not found' }, { status: 404 });
      }
      return failed(accountId, error);
    }
  },
);
