import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { getContactById } from '@/lib/db/repositories/contact.repo';
import {
  findOrCreateConversation,
  getConversationById,
} from '@/lib/db/repositories/inbox.repo';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import {
  sendMessageToConversation,
  validateSendMessageParams,
  SendMessageError,
} from '@/lib/whatsapp/send-message';
import { getT } from '@/lib/i18n/translate';

const t = getT('Api');

export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('agent');

    const limit = checkRateLimit(`send:${userId}`, RATE_LIMITS.send);
    if (!limit.success) {
      return rateLimitResponse(limit);
    }

    const body = await request.json();
    const {
      conversation_id: conversationIdInput,
      contact_id,
      message_type,
      content_text,
      media_url,
      filename,
      template_name,
      template_language,
      template_params,
      template_message_params,
      interactive_payload,
      reply_to_message_id,
    } = body;

    if ((!conversationIdInput && !contact_id) || !message_type) {
      return NextResponse.json(
        { error: t('send.idsRequired') },
        { status: 400 },
      );
    }

    try {
      validateSendMessageParams({
        messageType: message_type,
        contentText: content_text,
        mediaUrl: media_url,
        templateName: template_name,
        interactivePayload: interactive_payload,
      });
    } catch (err) {
      if (err instanceof SendMessageError) {
        return NextResponse.json({ error: err.message }, { status: err.status });
      }
      throw err;
    }

    let conversationId: string | null = null;

    if (conversationIdInput) {
      const conv = await getConversationById(accountId, conversationIdInput);
      if (!conv) {
        return NextResponse.json(
          { error: t('common.conversationNotFound') },
          { status: 404 },
        );
      }
      conversationId = conv.id;
    } else {
      const contact = await getContactById(accountId, contact_id);
      if (!contact) {
        return NextResponse.json(
          { error: t('send.contactNotFound') },
          { status: 404 },
        );
      }
      const { conversation } = await findOrCreateConversation(
        accountId,
        userId,
        contact_id,
      );
      conversationId = conversation.id;
    }

    try {
      const result = await sendMessageToConversation(accountId, {
        conversationId,
        messageType: message_type,
        contentText: content_text,
        mediaUrl: media_url,
        filename,
        templateName: template_name,
        templateLanguage: template_language,
        templateParams: template_params,
        templateMessageParams: template_message_params,
        interactivePayload: interactive_payload,
        replyToMessageId: reply_to_message_id,
        senderId: userId,
      });

      return NextResponse.json({
        success: true,
        conversation_id: conversationId,
        message_id: result.messageId,
        whatsapp_message_id: result.whatsappMessageId,
      });
    } catch (err) {
      if (err instanceof SendMessageError) {
        return NextResponse.json(
          { error: err.message },
          { status: err.status },
        );
      }
      throw err;
    }
  } catch (error) {
    console.error('Error in WhatsApp send POST:', error);
    return toErrorResponse(error);
  }
}
