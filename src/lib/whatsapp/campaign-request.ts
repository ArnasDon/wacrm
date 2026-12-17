// ============================================================
// One campaign per idempotency key, for the dashboard and the public API.
//
// The campaign takes the id of its row in `send_requests`, so one key can only
// ever produce one campaign. Whoever works on it renews the row: a repeat takes
// over only when there has been no news, and first looks for the campaign.
// ============================================================

import { log } from '@/lib/observability/log';
import { supabaseAdmin } from '@/lib/supabase/admin';

import {
  claimSend,
  finishSend,
  holdSend,
  inProgressError,
  releaseSend,
  unconfirmedError,
  type RequestIdentity,
  type SendHold,
} from './send-message-request';

/** Also the body the public API answers with. */
export interface LaunchAnswer {
  broadcast_id: string;
  status: 'sending';
  total_recipients: number;
  accepted: number;
  rejected: number;
}

export interface CreatedCampaign {
  broadcastId: string;
  accepted: number;
  rejected: number;
}

/** Pass both to `launchCampaign`. Without a key there is nothing to pass. */
export interface LaunchClaim {
  id?: string;
  beforeCreate?: () => Promise<void>;
}

/** Well under the time after which a request counts as abandoned. */
const RENEW_MS = 20_000;

const answerOf = ({ broadcastId, accepted, rejected }: CreatedCampaign): LaunchAnswer => ({
  broadcast_id: broadcastId,
  status: 'sending',
  total_recipients: accepted,
  accepted,
  rejected,
});

/** The campaign this request got to launch, if it did. */
async function launchedBefore(accountId: string, id: string): Promise<LaunchAnswer | null> {
  const db = supabaseAdmin();
  const { data, error } = await db
    .from('broadcasts')
    .select('total_recipients, pause_reason, audience_filter')
    .eq('id', id)
    .eq('account_id', accountId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  if (data.pause_reason !== 'creating') {
    return answerOf({
      broadcastId: id,
      accepted: data.total_recipients,
      rejected: data.audience_filter?.rejected ?? 0,
    });
  }
  // Its list was left halfway and nobody has been messaged: start over.
  const { error: removeError } = await db.from('broadcasts').delete().eq('id', id).eq('pause_reason', 'creating');
  if (removeError) throw removeError;
  return null;
}

/**
 * Runs `create` once per key. `repeated` is true when the campaign was already
 * there, whatever the content of this request. A request that created nothing
 * frees its key; if that cannot be known, it keeps it.
 */
export async function launchOnce(
  accountId: string,
  identity: RequestIdentity,
  create: (claim: LaunchClaim) => Promise<CreatedCampaign>
): Promise<{ answer: LaunchAnswer; repeated: boolean }> {
  if (!identity.key) return { answer: answerOf(await create({})), repeated: false };

  const claim = await claimSend(accountId, identity);
  let hold: SendHold | null;
  if (claim.state === 'new') {
    hold = { id: claim.id, since: claim.since };
  } else {
    const { row } = claim;
    if (claim.state === 'ended') {
      if (row.status !== 'done') throw unconfirmedError();
      return { answer: row.response as LaunchAnswer, repeated: true };
    }
    hold = await holdSend({ id: row.id, since: row.created_at });
    if (!hold) throw inProgressError();
    const earlier = await launchedBefore(accountId, row.id);
    if (earlier) {
      await finishSend(row.id, { status: 'done', response: { status: 202, body: earlier } });
      return { answer: earlier, repeated: true };
    }
  }

  const { id } = hold;
  // One renewal at a time: each one needs the date the last one left.
  let renewal: Promise<void> = Promise.resolve();
  const renew = () =>
    (renewal = renewal.catch(() => {}).then(async () => {
      if (hold) hold = await holdSend(hold);
    }));
  // A renewal that fails is tried again by the next one.
  const timer = setInterval(() => void renew().catch(() => {}), RENEW_MS);

  let answer: LaunchAnswer;
  try {
    const created = await create({
      id,
      beforeCreate: async () => {
        await renew();
        if (!hold) throw inProgressError();
      },
    });
    answer = answerOf(created);
  } catch (error) {
    clearInterval(timer);
    await renewal.catch(() => {});
    // Someone else has it now, and the key is theirs to free.
    if (!hold) throw error;
    let earlier: LaunchAnswer | null;
    try {
      earlier = await launchedBefore(accountId, id);
    } catch (cause) {
      log.error('campaign.launch_unknown', { accountId, broadcastId: id, error: cause });
      throw error;
    }
    if (!earlier) {
      await releaseSend(id, hold.since);
      throw error;
    }
    answer = earlier;
  } finally {
    clearInterval(timer);
  }
  await finishSend(id, { status: 'done', response: { status: 202, body: answer } });
  return { answer, repeated: false };
}
