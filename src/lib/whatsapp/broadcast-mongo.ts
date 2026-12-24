import {
  countBroadcastRecipientsByStatus,
  finalizeBroadcastStatus,
  transitionBroadcastRecipientStatus,
} from '@/lib/db/repositories/broadcast.repo';
import { sendTemplateMessage } from '@/lib/whatsapp/meta-api';
import { isRecipientNotAllowedError, phoneVariants } from '@/lib/whatsapp/phone-utils';
import type { MessageTemplate } from '@/types';

export interface MongoPlannedRecipient {
  recipientRowId: string;
  phone: string;
  params: string[];
}

export interface MongoBroadcastPlan {
  broadcastId: string;
  accountId: string;
  templateName: string;
  templateLanguage: string;
  phoneNumberId: string;
  accessToken: string;
  templateRow: MessageTemplate | null;
  planned: MongoPlannedRecipient[];
}

export async function finalizeMongoBroadcastStatus(
  accountId: string,
  broadcastId: string,
): Promise<void> {
  const pending = await countBroadcastRecipientsByStatus(accountId, broadcastId, 'pending');
  if (pending > 0) return;
  const [failed, total] = await Promise.all([
    countBroadcastRecipientsByStatus(accountId, broadcastId, 'failed'),
    countBroadcastRecipientsByStatus(accountId, broadcastId),
  ]);
  await finalizeBroadcastStatus(
    accountId,
    broadcastId,
    failed > 0 && failed === total ? 'failed' : 'sent',
  );
}

export async function deliverMongoBroadcast(plan: MongoBroadcastPlan): Promise<void> {
  for (const recipient of plan.planned) {
    const variants = phoneVariants(recipient.phone);
    let sentMessageId: string | null = null;
    let lastError: string | null = null;

    for (const variant of variants) {
      try {
        const result = await sendTemplateMessage({
          phoneNumberId: plan.phoneNumberId,
          accessToken: plan.accessToken,
          to: variant,
          accountId: plan.accountId,
          templateName: plan.templateName,
          language: plan.templateLanguage,
          template: plan.templateRow ?? undefined,
          params: recipient.params,
        });
        sentMessageId = result.messageId;
        lastError = null;
        break;
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Unknown error';
        lastError = message;
        if (!isRecipientNotAllowedError(message)) break;
      }
    }

    if (sentMessageId) {
      await transitionBroadcastRecipientStatus(
        plan.accountId,
        recipient.recipientRowId,
        'sent',
        { whatsappMessageId: sentMessageId, errorMessage: null },
      );
    } else {
      await transitionBroadcastRecipientStatus(
        plan.accountId,
        recipient.recipientRowId,
        'failed',
        { errorMessage: lastError || 'Unknown error' },
      );
    }
  }

  await finalizeMongoBroadcastStatus(plan.accountId, plan.broadcastId);
}
