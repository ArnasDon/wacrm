'use client';

import { useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import {
  AudienceChangedError,
  fetchCustomValueIndex,
  resolveAudience,
  type AudienceConfig,
} from '@/components/broadcasts/audience';
import {
  BATCH_SEND_ATTEMPTS,
  batchRetryDelayMs,
} from '@/components/broadcasts/batch-retry';
import { Contact, MessageTemplate } from '@/types';

/**
 * Variable mapping — each template placeholder (by key, usually "1",
 * "2", …) is resolved at send time. `field` maps to a built-in contact
 * field (name/phone/email/company); `custom_field` maps to a
 * contact_custom_values.value row keyed by the custom_fields.id stored
 * in `value`.
 */
export type VariableMapping =
  | { type: 'static'; value: string }
  | { type: 'field'; value: string }
  | { type: 'custom_field'; value: string };

interface BroadcastPayload {
  name: string;
  template: MessageTemplate;
  audience: AudienceConfig;
  variables: Record<string, VariableMapping>;
  /**
   * Media URL for an IMAGE/VIDEO/DOCUMENT header. Required at send
   * time for media-header templates — Meta rejects the send without
   * it. Passed through as `messageParams.headerMediaUrl`; the builder
   * falls back to the template's stored URL only when this is empty.
   */
  headerMediaUrl?: string;
  /**
   * The number of recipients the user confirmed. If the audience has
   * changed since, nothing is created and AudienceChangedError is thrown.
   */
  confirmedRecipients?: number;
}

interface UseBroadcastSendingReturn {
  createAndSendBroadcast: (payload: BroadcastPayload) => Promise<string>;
  isProcessing: boolean;
  progress: number;
}

/**
 * Meta rate-limit buffer. 10 per batch + 1 s pause matches the spec
 * and keeps us comfortably under Meta's per-phone-number messaging
 * rate so a large broadcast never trips the upstream limiter.
 *
 * A campaign is therefore many calls to `/api/whatsapp/broadcast`, not
 * one: keep `RATE_LIMITS.broadcast` above this pace.
 */
const SEND_BATCH_SIZE = 10;
const SEND_BATCH_DELAY_MS = 1000;

/** Attempts to save a result, including the first. */
const WRITE_ATTEMPTS = 4;
const WRITE_RETRY_MS = 1000;

/** `broadcast_recipients` inserts are independent of the send rate. */
const INSERT_BATCH_SIZE = 200;

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface BroadcastApiResult {
  phone: string;
  status: 'sent' | 'failed';
  whatsapp_message_id?: string;
  error?: string;
}

interface BroadcastApiResponse {
  error?: string;
  retryable?: boolean;
  results?: BroadcastApiResult[];
}

interface CreatedRecipient {
  id: string;
  contact: Contact | null;
}

/**
 * Per-contact resolution of custom-field placeholders. Static and
 * built-in-field mappings resolve synchronously; custom fields read
 * from a pre-built index to avoid N+1 queries during the send loop.
 */
function resolveVariables(
  variables: Record<string, VariableMapping>,
  contact: Contact,
  customValues?: Map<string, string>,
): string[] {
  // Keys are typically "1","2",... — numeric-aware sort keeps
  // {{1}} before {{10}}.
  const keys = Object.keys(variables).sort((a, b) => {
    const an = Number(a);
    const bn = Number(b);
    if (Number.isFinite(an) && Number.isFinite(bn)) return an - bn;
    return a.localeCompare(b);
  });

  return keys.map((key) => {
    const v = variables[key];
    if (v.type === 'static') return v.value;

    if (v.type === 'field') {
      const fieldMap: Record<string, string | undefined> = {
        name: contact.name,
        phone: contact.phone,
        email: contact.email,
        company: contact.company,
      };
      return fieldMap[v.value] ?? '';
    }

    // custom_field
    return customValues?.get(v.value) ?? '';
  });
}

/** Posts one batch, replaying it only while nothing can have been sent. */
async function sendBatch(body: unknown): Promise<BroadcastApiResult[]> {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch('/api/whatsapp/broadcast', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (res.ok) {
      return ((await res.json()) as BroadcastApiResponse).results ?? [];
    }

    const data = (await res.json().catch(() => ({}))) as BroadcastApiResponse;
    const retryIn =
      attempt < BATCH_SEND_ATTEMPTS
        ? batchRetryDelayMs(res.status, res.headers.get('Retry-After'), data.retryable)
        : null;
    if (retryIn === null) {
      throw new Error(data.error || 'Broadcast API request failed');
    }
    await sleep(retryIn);
  }
}

/** Repeats a write that can safely run twice, and logs it if it never lands. */
async function persist(
  label: string,
  write: () => PromiseLike<{ error: { message: string } | null }>,
): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    const { error } = await write();
    if (!error) return;
    if (attempt === WRITE_ATTEMPTS) {
      console.error(`Failed to save ${label}:`, error.message);
      return;
    }
    await sleep(WRITE_RETRY_MS);
  }
}

/**
 * Records what happened to a recipient. Only a `pending` row is touched,
 * so a repeat never overwrites a delivery status that already arrived.
 */
function recordOutcome(
  supabase: ReturnType<typeof createClient>,
  recipientId: string,
  outcome: Record<string, unknown>,
): Promise<void> {
  return persist(`recipient ${recipientId}`, () =>
    supabase
      .from('broadcast_recipients')
      .update(outcome)
      .eq('id', recipientId)
      .eq('status', 'pending'),
  );
}

export function useBroadcastSending(): UseBroadcastSendingReturn {
  const { accountId } = useAuth();
  const [isProcessing, setIsProcessing] = useState(false);
  const [progress, setProgress] = useState(0);

  async function createAndSendBroadcast(payload: BroadcastPayload): Promise<string> {
    setIsProcessing(true);
    setProgress(0);

    const supabase = createClient();

    try {
      // ── Step 0: Resolve current user ──────────────────────────────
      // broadcasts.user_id is NOT NULL + guarded by RLS
      // (auth.uid() = user_id). Without this, the INSERT below was
      // silently failing with 23502 / 42501 — the wizard would
      // no-op with no feedback.
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const user = session?.user;
      if (!user) {
        throw new Error('You are not signed in.');
      }
      if (!accountId) {
        throw new Error('Your profile is not linked to an account.');
      }

      // ── Step 1: Resolve audience contacts ─────────────────────────
      setProgress(5);
      const contactIds = await resolveAudience(supabase, payload.audience);

      if (contactIds.length === 0) {
        throw new Error('No contacts found for this audience.');
      }
      if (
        payload.confirmedRecipients !== undefined &&
        payload.confirmedRecipients !== contactIds.length
      ) {
        throw new AudienceChangedError();
      }

      // Loaded before anything is created: if the values cannot be read,
      // the campaign must not go out with blanks.
      const customValueIndex = await fetchCustomValueIndex(
        supabase,
        Object.values(payload.variables)
          .filter((v) => v.type === 'custom_field' && v.value)
          .map((v) => v.value),
      );

      // ── Step 2: Create broadcast row ──────────────────────────────
      setProgress(10);
      const { data: broadcast, error: broadcastError } = await supabase
        .from('broadcasts')
        .insert({
          user_id: user.id,
          account_id: accountId,
          name: payload.name,
          template_name: payload.template.name,
          template_language: payload.template.language ?? 'en_US',
          template_variables: payload.variables,
          audience_filter: {
            type: payload.audience.type,
            tagIds: payload.audience.tagIds,
            customField: payload.audience.customField,
            excludeTagIds: payload.audience.excludeTagIds,
          },
          status: 'sending',
          total_recipients: contactIds.length,
          sent_count: 0,
          delivered_count: 0,
          read_count: 0,
          replied_count: 0,
          failed_count: 0,
        })
        .select()
        .single();

      if (broadcastError || !broadcast) {
        throw new Error(
          `Failed to create broadcast: ${broadcastError?.message ?? 'unknown error'}`,
        );
      }

      // ── Step 3: Insert recipient rows ─────────────────────────────
      setProgress(20);
      const recipientRows = contactIds.map((contactId) => ({
        broadcast_id: broadcast.id,
        contact_id: contactId,
        status: 'pending' as const,
      }));
      const recipients: CreatedRecipient[] = [];

      for (let i = 0; i < recipientRows.length; i += INSERT_BATCH_SIZE) {
        const batch = recipientRows.slice(i, i + INSERT_BATCH_SIZE);
        const { data: created, error: recipientError } = await supabase
          .from('broadcast_recipients')
          .insert(batch)
          .select('id, contact:contacts(*)')
          .overrideTypes<CreatedRecipient[], { merge: false }>();
        if (recipientError) {
          // Previous impl logged and marched on — the broadcast then ran
          // with an incomplete recipient set, so webhook status updates
          // couldn't find some rows and the aggregate counts drifted.
          // Flip the broadcast to failed so the user sees the problem
          // immediately, then throw to abort the send loop.
          await supabase
            .from('broadcasts')
            .update({
              status: 'failed',
              failed_count: contactIds.length,
            })
            .eq('id', broadcast.id);
          throw new Error(
            `Failed to insert recipient batch ${i / INSERT_BATCH_SIZE + 1}: ${recipientError.message}`,
          );
        }
        recipients.push(...created);
      }

      // ── Step 4: Send in batches ───────────────────────────────────
      setProgress(30);
      let failedCount = 0;
      const totalRecipients = recipients.length;

      // Media-header templates (image/video/document) require a media
      // URL on every send. Collected in the personalize step and applied
      // to all recipients; falls back to the template's stored URL on the
      // server when omitted.
      const headerType = payload.template.header_type;
      const isMediaHeader =
        headerType === 'image' ||
        headerType === 'video' ||
        headerType === 'document';
      const headerMediaUrl = payload.headerMediaUrl?.trim();
      const messageParams =
        isMediaHeader && headerMediaUrl ? { headerMediaUrl } : undefined;

      for (let i = 0; i < recipients.length; i += SEND_BATCH_SIZE) {
        const batch = recipients.slice(i, i + SEND_BATCH_SIZE);

        const apiRecipients = batch
          .filter((r) => r.contact?.phone)
          .map((r) => ({
            phone: r.contact!.phone as string,
            params: r.contact
              ? resolveVariables(
                  payload.variables,
                  r.contact,
                  customValueIndex.get(r.contact.id),
                )
              : [],
            ...(messageParams ? { messageParams } : {}),
          }));

        try {
          const results =
            apiRecipients.length === 0
              ? []
              : await sendBatch({
                  recipients: apiRecipients,
                  template_name: payload.template.name,
                  template_language: payload.template.language ?? 'en_US',
                });
          const resultsByPhone = new Map(results.map((r) => [r.phone, r]));

          for (const recipient of batch) {
            const phone = recipient.contact?.phone;
            const result = phone ? resultsByPhone.get(phone) : undefined;

            if (!result) {
              failedCount++;
              await recordOutcome(supabase, recipient.id, {
                status: 'failed',
                error_message: 'No phone number on contact',
              });
              continue;
            }

            if (result.status === 'sent') {
              await recordOutcome(supabase, recipient.id, {
                status: 'sent',
                sent_at: new Date().toISOString(),
                whatsapp_message_id: result.whatsapp_message_id ?? null,
                error_message: null,
              });
            } else {
              failedCount++;
              await recordOutcome(supabase, recipient.id, {
                status: 'failed',
                error_message: result.error ?? 'Unknown error',
              });
            }
          }
        } catch (err) {
          for (const recipient of batch) {
            failedCount++;
            await recordOutcome(supabase, recipient.id, {
              status: 'failed',
              error_message: err instanceof Error ? err.message : 'Unknown error',
            });
          }
        }

        const progressPct =
          30 + Math.round(((i + batch.length) / totalRecipients) * 60);
        setProgress(progressPct);

        if (i + SEND_BATCH_SIZE < recipients.length) {
          await sleep(SEND_BATCH_DELAY_MS);
        }
      }

      // ── Step 5: Finalize status ───────────────────────────────────
      // Aggregate counts are maintained by the DB trigger (migration
      // 003); we only flip the final status here.
      setProgress(95);
      const finalStatus = failedCount === totalRecipients ? 'failed' : 'sent';
      await persist('the final status', () =>
        supabase
          .from('broadcasts')
          .update({ status: finalStatus })
          .eq('id', broadcast.id),
      );

      setProgress(100);
      return broadcast.id;
    } finally {
      setIsProcessing(false);
    }
  }

  return { createAndSendBroadcast, isProcessing, progress };
}
