import { after, NextResponse } from 'next/server';

import { isUuid } from '@/lib/api/v1/request';
import type { AccountContext } from '@/lib/auth/account';
import { withRoute } from '@/lib/auth/guard';
import { log } from '@/lib/observability/log';
import { changeCampaign, driveCampaign, type CampaignAction } from '@/lib/whatsapp/broadcast-core';

const ACTIONS: readonly CampaignAction[] = ['pause', 'resume', 'cancel'];
type Params = { params: Promise<{ id: string }> };

/** Whether the caller's account has this campaign. */
async function exists(ctx: AccountContext, id: string): Promise<boolean> {
  if (!isUuid(id)) return false;
  const { data, error } = await ctx.supabase
    .from('broadcasts')
    .select('id')
    .eq('id', id)
    .eq('account_id', ctx.accountId)
    .maybeSingle();
  if (error) throw error;
  return data !== null;
}

const notFound = () => NextResponse.json({ error: 'Campaign not found' }, { status: 404 });

/** Pause, resume or cancel. 409 when it already ended or changed meanwhile. */
export const PATCH = withRoute({ minRole: 'admin' }, async (ctx, request, { params }: Params) => {
  const { accountId } = ctx;
  const { id } = await params;
  if (!(await exists(ctx, id))) return notFound();
  const body = await request.json().catch(() => null);
  const action = ACTIONS.find((name) => name === body?.action);
  if (!action) return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
  try {
    if (!(await changeCampaign(accountId, id, action))) {
      return NextResponse.json(
        { error: 'The campaign cannot do that now', code: 'wrong_state' },
        { status: 409 },
      );
    }
    if (action === 'resume') after(() => driveCampaign(accountId, id));
    return NextResponse.json({ success: true });
  } catch (error) {
    log.error('campaign.not_changed', { accountId, broadcastId: id, code: action, error });
    return NextResponse.json({ error: 'Failed to change the campaign' }, { status: 500 });
  }
});

/**
 * Called by whoever is looking at a campaign under way: if a restart left it
 * without anybody working on it, this takes it up again. Sends nothing that
 * was not already ordered, so any member can ask.
 */
export const POST = withRoute({ minRole: 'viewer' }, async (ctx, _request, { params }: Params) => {
  const { id } = await params;
  if (!(await exists(ctx, id))) return notFound();
  after(() => driveCampaign(ctx.accountId, id));
  return NextResponse.json({ success: true }, { status: 202 });
});
