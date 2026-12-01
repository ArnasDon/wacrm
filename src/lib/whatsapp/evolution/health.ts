import type { SupabaseClient } from '@supabase/supabase-js';

const QUIET_HOURS = 6;

/**
 * A connected account that is sending but hasn't received anything may have
 * stalled. Silence alone (for example, overnight) is not enough to warn.
 */
export async function hasEvolutionInboundSilence(
  db: SupabaseClient,
  accountId: string,
  now = Date.now()
): Promise<boolean> {
  const cutoff = new Date(now - QUIET_HOURS * 60 * 60 * 1000).toISOString();
  const { data: config, error } = await db
    .from('whatsapp_config')
    .select('id')
    .eq('account_id', accountId)
    .eq('provider', 'evolution')
    .eq('status', 'connected')
    .lte('connected_at', cutoff)
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  if (!config) return false;

  const conversations = () =>
    db.from('conversations').select('id').eq('account_id', accountId);

  const [incoming, outgoing] = await Promise.all([
    conversations().gte('last_inbound_at', cutoff).limit(1),
    conversations().gte('last_reply_at', cutoff).limit(1),
  ]);
  if (incoming.error) throw incoming.error;
  if (outgoing.error) throw outgoing.error;
  return incoming.data.length === 0 && outgoing.data.length > 0;
}
