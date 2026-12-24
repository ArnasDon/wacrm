import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { getContactById } from '@/lib/db/repositories/contact.repo';
import {
  getConversationById,
  getMessageById,
  removeMessageReaction,
  upsertMessageReaction,
} from '@/lib/db/repositories/inbox.repo';
import { getWhatsappConfig } from '@/lib/db/repositories/whatsapp.repo';
import { publishRealtimeEvent } from '@/lib/realtime/bus';
import { sendReactionMessage } from '@/lib/whatsapp/meta-api';
import { decrypt } from '@/lib/whatsapp/encryption';
import { resolveContactSendTarget } from '@/lib/whatsapp/wa-identity';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { getT } from '@/lib/i18n/translate';

const t = getT('Api');

export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('agent');

    const limit = checkRateLimit(`react:${userId}`, RATE_LIMITS.react);
    if (!limit.success) return rateLimitResponse(limit);

    const body = await request.json();
    const { message_id, emoji } = body as { message_id?: string; emoji?: string };

    if (!message_id || typeof emoji !== 'string') {
      return NextResponse.json({ error: t('react.idEmojiRequired') }, { status: 400 });
    }

    const targetMessage = await getMessageById(accountId, message_id);
    if (!targetMessage) {
      return NextResponse.json({ error: t('react.messageNotFound') }, { status: 404 });
    }
    if (!targetMessage.message_id) {
      return NextResponse.json({ error: t('react.notSent') }, { status: 400 });
    }

    const conversation = await getConversationById(accountId, targetMessage.conversation_id);
    if (!conversation) {
      return NextResponse.json({ error: t('common.conversationNotFound') }, { status: 404 });
    }

    const contact = await getContactById(accountId, conversation.contact_id);
    const sendTarget = resolveContactSendTarget(contact);
    if (!sendTarget) {
      return NextResponse.json({ error: t('react.contactNoPhone') }, { status: 400 });
    }

    const config = await getWhatsappConfig(accountId);
    if (!config) {
      return NextResponse.json({ error: t('common.whatsappNotConfiguredDot') }, { status: 400 });
    }

    const accessToken = decrypt(config.access_token);
    try {
      await sendReactionMessage({
        phoneNumberId: config.phone_number_id,
        accessToken,
        to: sendTarget.target,
        targetMessageId: targetMessage.message_id,
        emoji,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : t('react.unknownMetaError');
      console.error('[whatsapp/react] Meta send failed:', message);
      return NextResponse.json({ error: t('react.metaError', { message }) }, { status: 502 });
    }

    if (emoji === '') {
      const deleted = await removeMessageReaction(accountId, targetMessage.id, 'agent', null);
      if (deleted) {
        publishRealtimeEvent({
          accountId,
          table: 'message_reactions',
          eventType: 'DELETE',
          old: {
            message_id: targetMessage.id,
            conversation_id: targetMessage.conversation_id,
            actor_type: 'agent',
            actor_id: null,
          },
        });
      }
    } else {
      const reaction = await upsertMessageReaction(accountId, {
        messageId: targetMessage.id,
        conversationId: targetMessage.conversation_id,
        actorType: 'agent',
        actorId: null,
        emoji,
      });
      publishRealtimeEvent({
        accountId,
        table: 'message_reactions',
        eventType: 'INSERT',
        new: reaction as unknown as Record<string, unknown>,
      });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Error in WhatsApp react POST:', error);
    return toErrorResponse(error);
  }
}
