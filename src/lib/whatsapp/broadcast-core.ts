// ============================================================
// Campaigns: creation and delivery. The dashboard and the public API create
// them; the server sends them, so closing the browser changes nothing.
//
//   launchCampaign()   stores the campaign with its recipients and puts it
//                      in the queue (`campaign.send`).
//   driveCampaign()    for `after()`: works on it until it ends.
//   changeCampaign()   pause, resume, cancel.
//
// Nobody is messaged twice: a recipient is marked `sending` before Meta is
// called, and whoever finds it like that later (the process died) or gets no
// answer marks it `unconfirmed`, which is never sent again on its own.
//
// The count columns of `broadcasts` belong to the database trigger.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';

import { findOrCreateContact } from '@/lib/api/v1/contacts';
import { drainJobs, registerHandler, type JobContext } from '@/lib/jobs';
import { log } from '@/lib/observability/log';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { decrypt } from '@/lib/whatsapp/encryption';
import { sendTemplateMessage } from '@/lib/whatsapp/meta-api';
import { MetaApiError } from '@/lib/whatsapp/meta-api-request';
import { isValidE164, sanitizePhoneForMeta } from '@/lib/whatsapp/phone-utils';
import { sendFailureKind, sendWithPhoneVariants } from '@/lib/whatsapp/send-message-common';
import { loadTemplateRow, TemplateMalformedError } from '@/lib/whatsapp/template-row';
import type { MessageTemplate } from '@/types';

/** A failure the caller can be told about; the route maps it. */
export class BroadcastError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, message: string, status: number) {
    super(message);
    this.name = 'BroadcastError';
    this.code = code;
    this.status = status;
  }
}

const CAMPAIGN_JOB = 'campaign.send';
const JOB_ATTEMPTS = 6;

/**
 * One campaign at a time per account, at this pace: well under Meta's limit
 * per number (80 messages a second), which the chats share.
 */
export const campaignPace = {
  perSecond: 10,
  /** A job ends after this many people or this long, so a restart waits little. */
  sliceSize: 50,
  sliceMs: 8_000,
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// ------------------------------------------------------------ creation

export interface CampaignInput {
  /** Chosen by the caller when the request has an idempotency key. */
  id?: string;
  /** Last thing before anything is stored. If it throws, nothing is. */
  beforeCreate?: () => Promise<void>;
  userId: string;
  name: string;
  templateName: string;
  templateLanguage: string;
  templateVariables?: unknown;
  audienceFilter?: unknown;
  headerMediaUrl?: string | null;
  recipients: Array<{ contactId: string; body: string[]; to?: string }>;
}

const INSERT_BLOCK = 500;

/** Nothing is sent unless the whole list was stored. Returns the campaign id. */
export async function launchCampaign(accountId: string, input: CampaignInput): Promise<string> {
  const db = supabaseAdmin();
  const { data: config, error: configError } = await db
    .from('whatsapp_config')
    .select('id')
    .eq('account_id', accountId)
    .maybeSingle();
  if (configError) throw internal('campaign.config_not_read', accountId, configError);
  if (!config) {
    throw new BroadcastError(
      'whatsapp_not_configured',
      'WhatsApp not configured. Please set up your WhatsApp integration first.',
      400
    );
  }
  try {
    await loadTemplateRow(db, accountId, input.templateName, input.templateLanguage);
  } catch (error) {
    if (error instanceof TemplateMalformedError) {
      throw new BroadcastError('template_malformed', error.message, 500);
    }
    throw internal('campaign.template_not_read', accountId, error);
  }

  await input.beforeCreate?.();
  const { data: broadcast, error } = await db
    .from('broadcasts')
    .insert({
      ...(input.id ? { id: input.id } : {}),
      account_id: accountId,
      user_id: input.userId,
      name: input.name,
      template_name: input.templateName,
      template_language: input.templateLanguage,
      template_variables: input.templateVariables ?? null,
      audience_filter: input.audienceFilter ?? null,
      header_media_url: input.headerMediaUrl ?? null,
      delivery_mode: 'server',
      status: 'paused',
      pause_reason: 'creating',
      total_recipients: input.recipients.length,
    })
    .select('id')
    .single();
  if (error) throw internal('campaign.not_created', accountId, error);
  const id = broadcast.id as string;

  try {
    for (let i = 0; i < input.recipients.length; i += INSERT_BLOCK) {
      const { error: rowsError } = await db.from('broadcast_recipients').insert(
        input.recipients.slice(i, i + INSERT_BLOCK).map(({ contactId, body, to }) => ({
          broadcast_id: id,
          contact_id: contactId,
          send_params: { body, ...(to ? { to } : {}) },
        }))
      );
      if (rowsError) throw rowsError;
    }
    const { data: started, error: startError } = await db.rpc('start_broadcast', {
      p_account: accountId,
      p_broadcast: id,
    });
    if (startError) throw startError;
    if (!started) throw new Error('The list of recipients is not complete');
  } catch (cause) {
    // Only while it has not started. If there was nothing to remove, it did
    // start and what got lost was the answer.
    const { data: removed, error: removeError } = await db
      .from('broadcasts')
      .delete()
      .eq('id', id)
      .eq('status', 'paused')
      .select('id');
    if (removeError || removed.length > 0) {
      throw internal('campaign.not_created', accountId, cause);
    }
  }
  log.event('campaign.created', { accountId, broadcastId: id, recipients: input.recipients.length });
  return id;
}

function internal(event: string, accountId: string, error: unknown): BroadcastError {
  log.error(event, { accountId, error });
  return new BroadcastError('internal', 'Failed to create broadcast', 500);
}

export interface BroadcastRecipientInput {
  /** E.164 phone. */
  to: string;
  /** Positional body params for the template ({{1}}, {{2}}…). */
  params?: string[];
}

export interface CreateBroadcastParams {
  id?: string;
  beforeCreate?: () => Promise<void>;
  name?: string | null;
  templateName: string;
  templateLanguage?: string | null;
  recipients: BroadcastRecipientInput[];
}

const MAX_RECIPIENTS = 1000;

/** Campaign of the public API: people come as phone numbers. */
export async function createBroadcast(
  db: SupabaseClient,
  accountId: string,
  auditUserId: string,
  params: CreateBroadcastParams
): Promise<{ broadcastId: string; accepted: number; rejected: number }> {
  const { templateName, recipients } = params;
  if (!templateName) {
    throw new BroadcastError('bad_request', "'template_name' is required", 400);
  }
  if (!Array.isArray(recipients) || recipients.length === 0) {
    throw new BroadcastError(
      'bad_request',
      "'recipients' must be a non-empty array of { to, params? }",
      400
    );
  }
  if (recipients.length > MAX_RECIPIENTS) {
    throw new BroadcastError(
      'bad_request',
      `A broadcast is capped at ${MAX_RECIPIENTS} recipients per request; split larger sends`,
      400
    );
  }

  // Invalid phones are dropped and counted, rather than aborting the rest.
  // By contact: a phone listed twice, or two that are the same person, is one
  // message, with the values of the first.
  const byContact = new Map<string, CampaignInput['recipients'][number]>();
  let rejected = 0;
  for (const recipient of recipients) {
    const to = sanitizePhoneForMeta(typeof recipient.to === 'string' ? recipient.to : '');
    if (!isValidE164(to)) {
      rejected++;
      continue;
    }
    const { id } = await findOrCreateContact(db, accountId, auditUserId, { phone: to });
    if (byContact.has(id)) continue;
    byContact.set(id, {
      contactId: id,
      to,
      body: Array.isArray(recipient.params)
        ? recipient.params.filter((p): p is string => typeof p === 'string')
        : [],
    });
  }
  if (byContact.size === 0) {
    throw new BroadcastError('bad_request', 'No recipients had a valid E.164 phone number', 400);
  }

  const broadcastId = await launchCampaign(accountId, {
    id: params.id,
    beforeCreate: params.beforeCreate,
    userId: auditUserId,
    name: params.name || `API broadcast (${templateName})`,
    templateName,
    templateLanguage: params.templateLanguage || 'en_US',
    audienceFilter: { type: 'api', rejected },
    recipients: [...byContact.values()],
  });
  return { broadcastId, accepted: byContact.size, rejected };
}

// ------------------------------------------------------------ delivery

interface Campaign {
  id: string;
  accountId: string;
  templateName: string;
  templateLanguage: string;
  headerMediaUrl: string | null;
  template: MessageTemplate | null;
  line: { phoneNumberId: string; accessToken: string };
}

/** Meta asks to slow down: the same person can be tried later. */
const SLOW_DOWN = new Set([4, 80007, 130429]);
const SLOW_DOWN_SECONDS = 60;
/** The line cannot send: going on would fail everybody who is left. */
const LINE_BLOCKED = new Set([10, 190, 200, 368, 131005, 131031, 131042, 131048]);

/** `paused`, with the reason the screen explains. Who is left stays `pending`. */
async function pauseCampaign(accountId: string, id: string, reason: string | null): Promise<boolean> {
  const { data, error } = await supabaseAdmin()
    .from('broadcasts')
    .update({ status: 'paused', pause_reason: reason })
    .eq('id', id)
    .eq('account_id', accountId)
    .eq('delivery_mode', 'server')
    .eq('status', 'sending')
    .select('id');
  if (error) throw error;
  if (data.length > 0) log.warn('campaign.paused', { accountId, broadcastId: id, code: reason });
  return data.length > 0;
}

/** Saves what happened to someone. Delivery statuses that came first stay. */
async function recordOutcome(recipientId: string, outcome: Record<string, unknown>): Promise<void> {
  for (let left = 4; ; left--) {
    const { error } = await supabaseAdmin()
      .from('broadcast_recipients')
      .update(outcome)
      .eq('id', recipientId)
      .in('status', ['sending', 'unconfirmed']);
    if (!error) return;
    if (left === 1) throw error;
    await sleep(500);
  }
}

async function loadCampaign(accountId: string, id: string): Promise<Campaign | null> {
  const db = supabaseAdmin();
  const { data, error } = await db
    .from('broadcasts')
    .select('id, template_name, template_language, header_media_url')
    .eq('id', id)
    .eq('account_id', accountId)
    .eq('delivery_mode', 'server')
    .eq('status', 'sending')
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;

  const { data: config, error: configError } = await db
    .from('whatsapp_config')
    .select('phone_number_id, access_token')
    .eq('account_id', accountId)
    .maybeSingle();
  if (configError) throw configError;
  if (!config) {
    await pauseCampaign(accountId, id, 'not_configured');
    return null;
  }
  let template: MessageTemplate | null;
  try {
    template = await loadTemplateRow(db, accountId, data.template_name, data.template_language);
  } catch (cause) {
    if (!(cause instanceof TemplateMalformedError)) throw cause;
    await pauseCampaign(accountId, id, 'template');
    return null;
  }
  return {
    id,
    accountId,
    templateName: data.template_name,
    templateLanguage: data.template_language,
    headerMediaUrl: data.header_media_url,
    template,
    line: { phoneNumberId: config.phone_number_id, accessToken: decrypt(config.access_token) },
  };
}

interface ClaimedRecipient {
  state: 'send' | 'done' | 'stopped';
  recipient_id: string;
  phone: string;
  send_params: { body?: string[] } | null;
}

/** `go_on`, or how long to wait before the next one; `stop` when it was paused. */
async function sendToRecipient(
  campaign: Campaign,
  recipient: ClaimedRecipient
): Promise<'go_on' | 'slow_down' | 'stop'> {
  const id = recipient.recipient_id;
  let wamid: string;
  try {
    if (!isValidE164(recipient.phone)) throw new Error('Invalid phone number format');
    wamid = await sendWithPhoneVariants(recipient.phone, (to) =>
      sendTemplateMessage({
        ...campaign.line,
        to,
        templateName: campaign.templateName,
        language: campaign.templateLanguage,
        template: campaign.template ?? undefined,
        params: recipient.send_params?.body ?? [],
        messageParams: campaign.headerMediaUrl
          ? { headerMediaUrl: campaign.headerMediaUrl }
          : undefined,
      })
    );
  } catch (error) {
    const kind = sendFailureKind(error);
    if (kind === 'unknown') {
      await recordOutcome(id, { status: 'unconfirmed', outcome_code: 'no_answer' });
      return 'go_on';
    }
    const code = error instanceof MetaApiError ? error.code : undefined;
    const blocked = code !== undefined && LINE_BLOCKED.has(code);
    const slowDown = code !== undefined && SLOW_DOWN.has(code);
    if (kind === 'not_sent' || blocked || slowDown) {
      await recordOutcome(id, { status: 'pending', attempted_at: null });
      if (kind === 'not_sent') throw error;
      if (slowDown) return 'slow_down';
      await pauseCampaign(campaign.accountId, campaign.id, 'meta_blocked');
      log.warn('campaign.line_blocked', { accountId: campaign.accountId, code, error });
      return 'stop';
    }
    await recordOutcome(id, {
      status: 'failed',
      error_message: error instanceof Error ? error.message : 'Unknown error',
    });
    return 'go_on';
  }
  await recordOutcome(id, {
    status: 'sent',
    sent_at: new Date().toISOString(),
    whatsapp_message_id: wamid,
    error_message: null,
    outcome_code: null,
    send_params: null,
  });
  return 'go_on';
}

/**
 * Sends to the next people and leaves the rest to another job. Jobs of one
 * campaign run one at a time (`order_key`), so anyone found in `sending` was
 * left there by a process that died.
 */
async function sendSlice(broadcastId: string, job: JobContext): Promise<void> {
  const db = supabaseAdmin();
  const { accountId } = job;
  const campaign = await loadCampaign(accountId, broadcastId);
  if (!campaign) return;

  const { data: orphans, error: orphanError } = await db
    .from('broadcast_recipients')
    .update({ status: 'unconfirmed', outcome_code: 'interrupted' })
    .eq('broadcast_id', broadcastId)
    .eq('status', 'sending')
    .select('id');
  if (orphanError) throw orphanError;
  if (orphans.length > 0) log.warn('campaign.interrupted', { broadcastId, unconfirmed: orphans.length });

  const startedAt = Date.now();
  let delay = 0;
  for (let n = 1; n <= campaignPace.sliceSize && !job.signal.aborted; n++) {
    const { data, error } = await db
      .rpc('claim_broadcast_recipient', { p_account: accountId, p_broadcast: broadcastId })
      .single();
    if (error) throw error;
    const recipient = data as ClaimedRecipient;
    if (recipient.state !== 'send') {
      if (recipient.state === 'done') log.event('campaign.finished', { broadcastId });
      return;
    }
    const next = await sendToRecipient(campaign, recipient);
    if (next === 'stop') return;
    if (next === 'slow_down') {
      delay = SLOW_DOWN_SECONDS;
      break;
    }
    if (Date.now() - startedAt > campaignPace.sliceMs) break;
    const wait = startedAt + (n * 1000) / campaignPace.perSecond - Date.now();
    if (wait > 0) await sleep(wait);
  }

  const { error } = await db.rpc('queue_broadcast', {
    p_account: accountId,
    p_broadcast: broadcastId,
    p_delay_seconds: delay,
  });
  if (error) throw error;
}

registerHandler<{ broadcastId: string }>(
  CAMPAIGN_JOB,
  async ({ broadcastId }, job) => {
    try {
      await sendSlice(broadcastId, job);
    } catch (error) {
      if (job.attempt < JOB_ATTEMPTS) throw error;
      // Nobody will try again on their own: leave it where a person can resume it.
      log.error('campaign.gave_up', { broadcastId, error });
      await pauseCampaign(job.accountId, broadcastId, 'error');
    }
  },
  {
    maxAttempts: JOB_ATTEMPTS,
    backoffMs: [5_000, 15_000, 60_000, 180_000],
    concurrency: 4,
    perAccount: 1,
    timeoutMs: 120_000,
  }
);

const DRIVE_MS = 30 * 60_000;
const driving = new Set<string>();

/**
 * Works on a campaign until it ends or someone stops it. For `after()`: the
 * minute cron does the same for what a restart left halfway, so neither needs
 * the other. Never throws.
 */
export async function driveCampaign(accountId: string, broadcastId: string): Promise<void> {
  if (driving.has(broadcastId)) return;
  driving.add(broadcastId);
  const deadline = Date.now() + DRIVE_MS;
  try {
    for (;;) {
      await drainJobs({ kinds: [CAMPAIGN_JOB], budgetMs: Math.max(0, deadline - Date.now()) });
      const { data, error } = await supabaseAdmin().rpc('queue_broadcast', {
        p_account: accountId,
        p_broadcast: broadcastId,
      });
      if (error) throw error;
      // Set by `drainJobs` on SIGTERM: holding the process would not help.
      const stopping = (globalThis as { __jobsStopping?: boolean }).__jobsStopping;
      if (data !== true || stopping || Date.now() > deadline) return;
      // Waiting for a retry, for Meta's limit or for another campaign.
      await sleep(3_000);
    }
  } catch (error) {
    log.error('campaign.drive_failed', { accountId, broadcastId, error });
  } finally {
    driving.delete(broadcastId);
  }
}

// ------------------------------------------------------------- control

export type CampaignAction = 'pause' | 'resume' | 'cancel';

/** False when the campaign was not in a state that allows it. */
export async function changeCampaign(
  accountId: string,
  broadcastId: string,
  action: CampaignAction
): Promise<boolean> {
  if (action === 'pause') return pauseCampaign(accountId, broadcastId, 'user');
  const { data, error } = await supabaseAdmin().rpc(
    action === 'resume' ? 'start_broadcast' : 'cancel_broadcast',
    { p_account: accountId, p_broadcast: broadcastId }
  );
  if (error) throw error;
  if (data) log.event(`campaign.${action === 'resume' ? 'resumed' : 'cancelled'}`, { accountId, broadcastId });
  return data === true;
}
