'use client';

import { useState } from 'react';
import { useAuth } from '@/hooks/use-auth';
import {
  BATCH_SEND_ATTEMPTS,
  batchRetryDelayMs,
} from '@/lib/broadcast-retry';
import { type AudienceConfig } from '@/lib/broadcast-audience';
import { contactVariableValue } from '@/lib/broadcast-variables';
import { Broadcast, BroadcastRecipient, Contact, MessageTemplate } from '@/types';
import { getT } from '@/lib/i18n/translate';

export type {
  AudienceConfig,
  CustomFieldFilter,
  CustomFieldOperator,
} from '@/lib/broadcast-audience';

export type VariableMapping =
  | { type: 'static'; value: string }
  | { type: 'field'; value: string }
  | { type: 'custom_field'; value: string };

interface BroadcastPayload {
  name: string;
  template: MessageTemplate;
  audience: AudienceConfig;
  variables: Record<string, VariableMapping>;
  headerMediaUrl?: string;
}

export type BroadcastSendInterruption = 'lease_lost' | 'lease_error';

export interface BroadcastSendOutcome {
  broadcastId: string;
  interruption: BroadcastSendInterruption | null;
}

interface UseBroadcastSendingReturn {
  createAndSendBroadcast: (payload: BroadcastPayload) => Promise<BroadcastSendOutcome>;
  isProcessing: boolean;
  progress: number;
}

const SEND_BATCH_SIZE = 10;
const SEND_BATCH_DELAY_MS = 1000;

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class DeliveryLeaseInterrupted extends Error {
  constructor(readonly interruption: BroadcastSendInterruption) {
    super(interruption);
  }
}

interface BroadcastApiResult {
  phone: string;
  status: 'sent' | 'failed';
  whatsapp_message_id?: string;
  error?: string;
}

/**
 * Per-contact resolution of custom-field placeholders. Kept exported for unit tests
 * and shared callers.
 */
export function resolveVariables(
  variables: Record<string, VariableMapping>,
  contact: Contact,
  customValues?: Map<string, string>,
): string[] {
  const keys = Object.keys(variables).sort((a, b) => {
    const an = Number(a);
    const bn = Number(b);
    if (Number.isFinite(an) && Number.isFinite(bn)) return an - bn;
    return a.localeCompare(b);
  });

  return keys.map((key) => {
    const v = variables[key];
    if (v.type === 'static') return v.value;
    if (v.type === 'field') return contactVariableValue(contact, v.value) ?? '';
    return customValues?.get(v.value) ?? '';
  });
}

async function leaseCall(
  broadcastId: string,
  action: 'acquire' | 'renew',
  held?: string | null,
): Promise<string> {
  let res: Response;
  try {
    res = await fetch(`/api/broadcasts/${broadcastId}/lease`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(action === 'renew' ? { action, held } : { action }),
    });
  } catch (err) {
    console.error('[broadcast] delivery lease request failed:', err);
    throw new DeliveryLeaseInterrupted('lease_error');
  }

  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error('[broadcast] delivery lease request failed:', body?.error ?? res.status);
    throw new DeliveryLeaseInterrupted('lease_error');
  }
  if (body.status === 'held' && typeof body.lease === 'string') {
    return body.lease;
  }
  throw new DeliveryLeaseInterrupted('lease_lost');
}

async function updateRecipient(
  broadcastId: string,
  recipientId: string,
  patch: {
    status: 'sent' | 'failed';
    whatsapp_message_id?: string | null;
    error_message?: string | null;
  },
): Promise<void> {
  await fetch(`/api/broadcasts/${broadcastId}/recipients/${recipientId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
}

export function useBroadcastSending(): UseBroadcastSendingReturn {
  const t = getT('Broadcasts.sending');
  const { accountId } = useAuth();
  const [isProcessing, setIsProcessing] = useState(false);
  const [progress, setProgress] = useState(0);

  async function createAndSendBroadcast(payload: BroadcastPayload): Promise<BroadcastSendOutcome> {
    setIsProcessing(true);
    setProgress(0);

    try {
      if (!accountId) {
        throw new Error(t('notLinkedToAccount'));
      }

      setProgress(10);
      const createRes = await fetch('/api/broadcasts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: payload.name,
          template_name: payload.template.name,
          template_language: payload.template.language ?? 'en_US',
          template_variables: payload.variables,
          audience: payload.audience,
          status: 'sending',
        }),
      });

      const createBody = (await createRes.json().catch(() => ({}))) as {
        error?: string;
        broadcast?: Broadcast;
        recipients?: BroadcastRecipient[];
      };

      if (!createRes.ok || !createBody.broadcast) {
        throw new Error(
          t('createBroadcastFailed', {
            error: createBody?.error ?? t('unknownErrorLower'),
          }),
        );
      }

      const broadcast = createBody.broadcast;
      const recipients = createBody.recipients ?? [];
      if (recipients.length === 0) {
        throw new Error(t('noContactsForAudience'));
      }

      setProgress(30);
      let failedCount = 0;
      const totalRecipients = recipients.length;

      const headerType = payload.template.header_type;
      const isMediaHeader =
        headerType === 'image' ||
        headerType === 'video' ||
        headerType === 'document';
      const headerMediaUrl = payload.headerMediaUrl?.trim();
      const messageParams =
        isMediaHeader && headerMediaUrl ? { headerMediaUrl } : undefined;

      let heldLease: string | null = null;
      const keepDeliveryLease = async () => {
        heldLease =
          heldLease === null
            ? await leaseCall(broadcast.id, 'acquire')
            : await leaseCall(broadcast.id, 'renew', heldLease);
      };
      let interruption: BroadcastSendInterruption | null = null;

      for (let i = 0; i < recipients.length; i += SEND_BATCH_SIZE) {
        const batch = recipients.slice(i, i + SEND_BATCH_SIZE);

        const apiRecipients = batch
          .filter((r) => r.contact?.phone)
          .map((r) => ({
            phone: r.contact!.phone as string,
            params: Array.isArray(r.template_params) ? r.template_params : [],
            ...(messageParams ? { messageParams } : {}),
          }));

        if (apiRecipients.length === 0) continue;

        try {
          await keepDeliveryLease();
        } catch (err) {
          if (!(err instanceof DeliveryLeaseInterrupted)) throw err;
          interruption = err.interruption;
          break;
        }

        try {
          let data: { error?: string; results?: BroadcastApiResult[] } = {};
          for (let attempt = 1; ; attempt++) {
            const res = await fetch('/api/whatsapp/broadcast', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                recipients: apiRecipients,
                template_name: payload.template.name,
                template_language: payload.template.language ?? 'en_US',
              }),
            });

            data = await res.json();
            if (res.ok) break;

            const retryIn =
              attempt < BATCH_SEND_ATTEMPTS
                ? batchRetryDelayMs(res.status, res.headers.get('Retry-After'))
                : null;
            if (retryIn === null) {
              throw new Error(data.error || t('apiRequestFailed'));
            }
            await sleep(retryIn);
            await keepDeliveryLease();
          }

          const resultsByPhone = new Map<string, BroadcastApiResult>();
          for (const r of (data.results ?? []) as BroadcastApiResult[]) {
            resultsByPhone.set(r.phone, r);
          }

          for (const recipient of batch) {
            const phone = recipient.contact?.phone;
            const result = phone ? resultsByPhone.get(phone) : undefined;

            if (!result) {
              failedCount++;
              await updateRecipient(broadcast.id, recipient.id, {
                status: 'failed',
                error_message: t('noPhoneOnContact'),
              });
              continue;
            }

            if (result.status === 'sent') {
              await updateRecipient(broadcast.id, recipient.id, {
                status: 'sent',
                whatsapp_message_id: result.whatsapp_message_id ?? null,
                error_message: null,
              });
            } else {
              failedCount++;
              await updateRecipient(broadcast.id, recipient.id, {
                status: 'failed',
                error_message: result.error ?? t('unknownError'),
              });
            }
          }
        } catch (err) {
          if (err instanceof DeliveryLeaseInterrupted) {
            interruption = err.interruption;
            break;
          }
          for (const recipient of batch) {
            failedCount++;
            await updateRecipient(broadcast.id, recipient.id, {
              status: 'failed',
              error_message: err instanceof Error ? err.message : t('unknownError'),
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

      setProgress(95);
      if (!interruption) {
        const finalStatus = failedCount === totalRecipients ? 'failed' : 'sent';
        await fetch(`/api/broadcasts/${broadcast.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: finalStatus, held_lease: heldLease }),
        });
      }

      setProgress(100);
      return { broadcastId: broadcast.id, interruption };
    } finally {
      setIsProcessing(false);
    }
  }

  return { createAndSendBroadcast, isProcessing, progress };
}
