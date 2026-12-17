import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { withRoute } from '@/lib/auth/guard';
import { findOrCreateConversation } from '@/lib/whatsapp/resolve-conversation';
import {
  sendMessageToConversation,
  validateSendMessageParams,
  SendMessageError,
  type SendMessageResult,
} from '@/lib/whatsapp/send-message';
import {
  findReplay,
  hashRequest,
  readIdempotencyKey,
} from '@/lib/whatsapp/send-message-request';
import { describeError } from '@/lib/whatsapp/webhook-processing-log';

const respond = (result: SendMessageResult) => ({
  status: 200,
  body: {
    success: true,
    message_id: result.messageId,
    // The inbox orders and looks up messages by this, not by its own clock.
    created_at: result.createdAt,
    whatsapp_message_id: result.whatsappMessageId,
  },
});

function sendErrorResponse(err: SendMessageError) {
  // The first attempt is still running: whoever asks cannot know how it ends.
  const status = err.code === 'idempotency_in_progress' ? 504 : err.status;
  return NextResponse.json({ error: err.message, code: err.code }, { status });
}

// The dashboard's outbound-send endpoint. It owns auth, per-user rate
// limiting, and the two ways the UI targets a thread — an existing
// `conversation_id` (inbox) or a `contact_id` (Contact detail →
// find-or-create the conversation). The actual Meta plumbing (validate
// → send → persist → pause flows) lives in the shared
// `sendMessageToConversation` core, which the public `/api/v1/messages`
// endpoint reuses. This route is a thin adapter: resolve the
// conversation, delegate, then map `SendMessageError` back onto the
// dashboard's internal `{ error }` shape.
// Sending a message is an operation, so `agent`. A `viewer` is
// read-only by definition and, until P0-SEC-02, could call this route
// and message a customer.
export const POST = withRoute({ minRole: 'agent', permissions: ['conversations.read', 'conversations.write'] }, async (ctx, request) => {
  const { supabase, userId, accountId } = ctx;
  try {
    // Per-user rate limit. Bucket key is scoped to this route so
    // `/broadcast` has an independent budget.
    const limit = checkRateLimit(`send:${userId}`, RATE_LIMITS.send);
    if (!limit.success) {
      return rateLimitResponse(limit);
    }

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ error: 'Request body must be a JSON object' }, { status: 400 });
    }
    const {
      // `conversation_id` targets an existing thread (inbox). `contact_id`
      // lets a caller initiate from a contact that may have no conversation
      // yet (Contact detail → Send template) — we find-or-create one below.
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
        {
          error:
            'Either conversation_id or contact_id, plus message_type, are required',
        },
        { status: 400 }
      );
    }

    // The inbox sends one key per message, so that retrying after a lost
    // answer never sends it twice.
    const identity = { scope: 'inbox.message', key: null as string | null, hash: null as string | null };

    // Validate the message shape up front — before the contact_id path
    // finds-or-creates a conversation — so an invalid payload 400s
    // without leaving an orphan empty conversation behind.
    try {
      validateSendMessageParams({
        messageType: message_type,
        contentText: content_text,
        mediaUrl: media_url,
        templateName: template_name,
        interactivePayload: interactive_payload,
      });
      identity.key = readIdempotencyKey(request, body.idempotency_key);
      if (identity.key) {
        identity.hash = hashRequest({ ...body, user: userId });
        const replay = await findReplay(accountId, identity);
        if (replay) return NextResponse.json(replay.body, { status: replay.status });
      }
    } catch (err) {
      if (err instanceof SendMessageError) return sendErrorResponse(err);
      throw err;
    }

    // Resolve the target conversation. With `conversation_id` we load the
    // existing thread; with `contact_id` we find-or-create one for the
    // contact so a business-initiated template send (Contact detail view)
    // reuses the shared send core below.
    let conversationId: string | null = null;

    if (conversationIdInput) {
      const { data, error: convError } = await supabase
        .from('conversations')
        .select('id')
        .eq('id', conversationIdInput)
        .eq('account_id', accountId)
        .single();

      if (convError || !data) {
        return NextResponse.json(
          { error: 'Conversation not found' },
          { status: 404 }
        );
      }
      conversationId = data.id;
    } else {
      // contact_id path: verify the contact is in this account first so a
      // caller can't open a conversation against someone else's contact.
      const { data: contactRow, error: contactErr } = await supabase
        .from('contacts')
        .select('id')
        .eq('id', contact_id)
        .eq('account_id', accountId)
        .maybeSingle();

      if (contactErr || !contactRow) {
        return NextResponse.json(
          { error: 'Contact not found' },
          { status: 404 }
        );
      }

      // Same thread whoever opens it first: an inbound message, this route
      // or the public API. Runs under the caller's RLS.
      const { conversation } = await findOrCreateConversation(supabase, {
        accountId,
        contactId: contactRow.id,
        userId,
      });
      conversationId = conversation.id;
    }

    if (!conversationId) {
      return NextResponse.json(
        { error: 'Conversation not found' },
        { status: 404 }
      );
    }

    // Delegate to the shared send core (validates, sends to Meta with
    // phone-variant retry, persists, pauses active flow runs). Its
    // `SendMessageError` carries a machine code + HTTP status; the
    // dashboard maps it to the internal `{ error }` shape.
    try {
      const result = await sendMessageToConversation(supabase, accountId, {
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
        request: { ...identity, respond },
      }, supabaseAdmin());

      const { status, body: answer } = result.replay ?? respond(result);
      return NextResponse.json(answer, { status });
    } catch (err) {
      if (err instanceof SendMessageError) return sendErrorResponse(err);
      throw err;
    }
  } catch (error) {
    console.error('Error in WhatsApp send POST:', describeError(error));
    return NextResponse.json(
      { error: 'Failed to send message' },
      { status: 500 }
    );
  }
});
