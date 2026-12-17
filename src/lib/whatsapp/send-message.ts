// ============================================================
// Outbound message send — the core that both the dashboard's
// `/api/whatsapp/send` route and the public `/api/v1/messages`
// endpoint call.
//
// Given a conversation and message params, this:
//   1. validates the params for the message type,
//   2. loads the conversation + contact + WhatsApp config,
//   3. sends to Meta (with phone-variant retry + contact auto-fix),
//   4. persists the message + updates the conversation,
//   5. pauses any active Flow run for the contact (agent stepped in).
//
// It is transport-agnostic: it takes a `SupabaseClient` and an
// `accountId` and throws `SendMessageError` on failure. The callers
// own auth, rate-limiting, body parsing, and mapping the error to
// their respective response shapes (internal `{ error }` vs the v1
// envelope). Behaviour is identical to the original inline route —
// this is a straight extraction so the public endpoint can reuse it
// without duplicating ~250 lines of Meta plumbing.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';

import {
  sendTextMessage,
  sendTemplateMessage,
  sendMediaMessage,
  sendInteractiveButtons,
  sendInteractiveList,
  type MediaKind,
} from '@/lib/whatsapp/meta-api';
import {
  validateInteractivePayload,
  interactivePayloadPreviewText,
  type InteractiveMessagePayload,
} from '@/lib/whatsapp/interactive';
import { decrypt, encrypt, isLegacyFormat } from '@/lib/whatsapp/encryption';
import { supabaseAdmin } from '@/lib/supabase/admin';
import {
  sanitizePhoneForMeta,
  isValidE164,
} from '@/lib/whatsapp/phone-utils';
import { log } from '@/lib/observability/log';
import { SendMessageError } from '@/lib/whatsapp/send-message-error';
import {
  sendFailureKind,
  sendWithPhoneVariants,
  storeSentMessage,
} from '@/lib/whatsapp/send-message-common';
import {
  claimSend,
  finishSend,
  releaseSend,
  unconfirmedError,
  type RequestIdentity,
  type SendRequestRow,
  type StoredResponse,
} from '@/lib/whatsapp/send-message-request';
import { loadTemplateRow, TemplateMalformedError } from '@/lib/whatsapp/template-row';
import type { MessageTemplate } from '@/types';

const MEDIA_KINDS = ['image', 'video', 'document', 'audio'] as const;
const VALID_MESSAGE_TYPES = [
  'text',
  'template',
  'interactive',
  ...MEDIA_KINDS,
] as const;

export { SendMessageError };

export interface SendMessageParams {
  conversationId: string;
  messageType: string;
  contentText?: string | null;
  mediaUrl?: string | null;
  filename?: string | null;
  templateName?: string | null;
  templateLanguage?: string | null;
  /** Legacy positional body params (only used if messageParams.body unset). */
  templateParams?: string[];
  /** Structured template params (header/body/buttons). */
  templateMessageParams?: unknown;
  /** Structured payload for `messageType === 'interactive'`. */
  interactivePayload?: InteractiveMessagePayload | null;
  replyToMessageId?: string | null;
  /**
   * User id of the person who wrote the message; the caller takes it from
   * the session, never from the request body. Omit it for API-key sends.
   */
  senderId?: string | null;
  /**
   * Identity of the request, to answer a repeat with the first answer.
   * `respond` builds the answer that is kept.
   */
  request?: RequestIdentity & {
    respond: (result: SendMessageResult) => StoredResponse;
  };
}

export interface SendMessageResult {
  /** Our `messages.id` (the persisted row). */
  messageId: string;
  /** When it was stored: the inbox orders and looks up messages by this. */
  createdAt: string;
  /** Meta's `wamid` for the delivered message. */
  whatsappMessageId: string;
  /** Set when this was a repeat: the answer given the first time. */
  replay?: StoredResponse;
}

/**
 * Send a message in an existing conversation and persist it.
 *
 * `db` may be an RLS-scoped user client (dashboard) or the service-
 * role client (public API) — every query is filtered by `accountId`
 * either way, so tenancy holds regardless of which client is passed.
 * The message row itself is always written by the server: the browser
 * role cannot insert into `messages` (migration 074).
 */
/**
 * Validate the message-shape params (type, required content, caption
 * cap) independently of any DB state, throwing `SendMessageError` on a
 * bad payload. Exported so a caller can reject a malformed request
 * *before* it finds-or-creates a contact/conversation — otherwise an
 * invalid payload leaves an orphan empty conversation behind. The send
 * core calls this too, so validation can't be skipped.
 */
export function validateSendMessageParams(params: {
  messageType: string;
  contentText?: string | null;
  mediaUrl?: string | null;
  templateName?: string | null;
  interactivePayload?: InteractiveMessagePayload | null;
}): void {
  const { messageType, contentText, mediaUrl, templateName, interactivePayload } =
    params;

  if (!messageType) {
    throw new SendMessageError('bad_request', 'message_type is required', 400);
  }

  const isMediaKind = (MEDIA_KINDS as readonly string[]).includes(messageType);

  if (!(VALID_MESSAGE_TYPES as readonly string[]).includes(messageType)) {
    throw new SendMessageError(
      'bad_request',
      `Unsupported message_type "${messageType}"`,
      400
    );
  }

  if (messageType === 'text' && !contentText) {
    throw new SendMessageError(
      'bad_request',
      'content_text is required for text messages',
      400
    );
  }

  if (messageType === 'template' && !templateName) {
    throw new SendMessageError(
      'bad_request',
      'template_name is required for template messages',
      400
    );
  }

  // Interactive: validate the full structured payload against Meta's
  // limits up front so a bad payload 400s before we touch Meta.
  if (messageType === 'interactive') {
    const result = validateInteractivePayload(interactivePayload);
    if (!result.ok) {
      throw new SendMessageError('bad_request', result.error, 400);
    }
  }

  if (isMediaKind && !mediaUrl) {
    throw new SendMessageError(
      'bad_request',
      `media_url is required for ${messageType} messages`,
      400
    );
  }

  // Meta caps media captions at 1024 chars (audio carries none).
  if (
    isMediaKind &&
    messageType !== 'audio' &&
    typeof contentText === 'string' &&
    contentText.length > 1024
  ) {
    throw new SendMessageError(
      'bad_request',
      'Caption exceeds the 1024-character limit',
      400
    );
  }
}

export async function sendMessageToConversation(
  db: SupabaseClient,
  accountId: string,
  params: SendMessageParams,
  credentialsDb: SupabaseClient = db
): Promise<SendMessageResult> {
  const {
    conversationId,
    messageType,
    contentText,
    mediaUrl,
    filename,
    templateName,
    templateLanguage,
    templateParams,
    templateMessageParams,
    interactivePayload,
    replyToMessageId,
    senderId,
  } = params;

  if (!conversationId) {
    throw new SendMessageError(
      'bad_request',
      'conversation_id is required',
      400
    );
  }

  validateSendMessageParams({
    messageType,
    contentText,
    mediaUrl,
    templateName,
    interactivePayload,
  });

  const isMediaKind = (MEDIA_KINDS as readonly string[]).includes(messageType);

  // Conversation + contact, account-scoped.
  const { data: conversation, error: convError } = await db
    .from('conversations')
    .select('*, contact:contacts(*)')
    .eq('id', conversationId)
    .eq('account_id', accountId)
    .single();

  if (convError || !conversation) {
    throw new SendMessageError('not_found', 'Conversation not found', 404);
  }

  const contact = conversation.contact;
  if (!contact?.phone) {
    throw new SendMessageError(
      'bad_request',
      'Contact phone number not found',
      400
    );
  }

  const sanitizedPhone = sanitizePhoneForMeta(contact.phone);
  if (!isValidE164(sanitizedPhone)) {
    throw new SendMessageError(
      'bad_request',
      'Invalid phone number format',
      400
    );
  }

  // WhatsApp config, account-scoped.
  const { data: config, error: configError } = await credentialsDb
    .from('whatsapp_config')
    .select('*')
    .eq('account_id', accountId)
    .single();

  if (configError || !config) {
    throw new SendMessageError(
      'whatsapp_not_configured',
      'WhatsApp not configured. Please set up your WhatsApp integration first.',
      400
    );
  }

  const accessToken = decrypt(config.access_token);

  // Self-heal legacy CBC ciphertexts. Fire-and-forget; idempotent.
  if (isLegacyFormat(config.access_token)) {
    void credentialsDb
      .from('whatsapp_config')
      .update({ access_token: encrypt(accessToken) })
      .eq('id', config.id)
      .eq('account_id', accountId)
      .eq('access_token', config.access_token)
      .then(({ error }: { error: { message: string } | null }) => {
        if (error) {
          log.warn('credential.upgrade_failed', { accountId, error });
        }
      });
  }

  // Resolve the reply target to its Meta message_id. The parent must
  // belong to this same conversation — otherwise a caller could quote
  // messages they can't see by guessing UUIDs.
  let contextMessageId: string | undefined;
  if (replyToMessageId) {
    const { data: parent, error: parentError } = await db
      .from('messages')
      .select('message_id, conversation_id')
      .eq('id', replyToMessageId)
      .eq('conversation_id', conversationId)
      .maybeSingle();

    if (parentError || !parent) {
      throw new SendMessageError(
        'bad_request',
        'reply_to_message_id not found in this conversation',
        400
      );
    }
    if (!parent.message_id) {
      log.warn('message.reply_context_missing', { accountId, conversationId });
    } else {
      contextMessageId = parent.message_id;
    }
  }

  // Template row (for header + button components).
  let templateRow: MessageTemplate | null = null;
  if (messageType === 'template' && templateName) {
    try {
      templateRow = await loadTemplateRow(db, accountId, templateName, templateLanguage);
    } catch (err) {
      const malformed = err instanceof TemplateMalformedError;
      if (!malformed) log.error('template.not_read', { accountId, error: err });
      throw new SendMessageError(
        malformed ? 'template_malformed' : 'internal',
        malformed ? err.message : 'Could not read the template. Nothing was sent.',
        500
      );
    }
  }

  const attempt = async (phone: string): Promise<{ messageId: string }> => {
    if (messageType === 'template') {
      return sendTemplateMessage({
        phoneNumberId: config.phone_number_id,
        accessToken,
        to: phone,
        templateName: templateName!,
        language: templateLanguage || 'en_US',
        template: templateRow ?? undefined,
        messageParams: templateMessageParams ?? undefined,
        params: templateParams || [],
        contextMessageId,
      });
    }
    if (isMediaKind) {
      return sendMediaMessage({
        phoneNumberId: config.phone_number_id,
        accessToken,
        to: phone,
        kind: messageType as MediaKind,
        link: mediaUrl!,
        caption: contentText || undefined,
        filename: filename || undefined,
        contextMessageId,
      });
    }
    if (messageType === 'interactive') {
      const p = interactivePayload!;
      if (p.kind === 'buttons') {
        return sendInteractiveButtons({
          phoneNumberId: config.phone_number_id,
          accessToken,
          to: phone,
          bodyText: p.body,
          headerText: p.header || undefined,
          footerText: p.footer || undefined,
          buttons: p.buttons,
          contextMessageId,
        });
      }
      return sendInteractiveList({
        phoneNumberId: config.phone_number_id,
        accessToken,
        to: phone,
        bodyText: p.body,
        buttonLabel: p.button_label,
        headerText: p.header || undefined,
        footerText: p.footer || undefined,
        sections: p.sections,
        contextMessageId,
      });
    }
    return sendTextMessage({
      phoneNumberId: config.phone_number_id,
      accessToken,
      to: phone,
      text: contentText!,
      contextMessageId,
    });
  };

  const request = params.request ?? null;
  const claim = await claimSend(accountId, request ?? { scope: 'message' });
  if (claim.state !== 'new') {
    return repeatedSend(accountId, claim.row, request!.respond);
  }

  // A person is answering: drop the AI reply still being prepared for this
  // thread. Done before the send, so it cannot go out while Meta is working.
  if (senderId) {
    const { error: cancelError } = await supabaseAdmin()
      .from('conversations')
      .update({ ai_dispatch_id: null })
      .eq('id', conversationId)
      .eq('account_id', accountId);
    if (cancelError) {
      log.error('ai.cancel_failed', { accountId, conversationId, error: cancelError });
    }
  }

  let waMessageId: string;
  try {
    waMessageId = await sendWithPhoneVariants(sanitizedPhone, attempt, {
      db,
      id: contact.id,
      accountId,
    });
  } catch (err) {
    const failure = sendFailureKind(err);
    log.warn('message.not_sent', { accountId, conversationId, code: failure, error: err });
    if (failure === 'unknown') {
      await finishSend(claim.id, { status: 'unconfirmed' });
      throw unconfirmedError();
    }
    await releaseSend(claim.id);
    const message = err instanceof Error ? err.message : 'Unknown Meta API error';
    throw new SendMessageError('meta_error', `Meta API error: ${message}`, 502);
  }

  // Persist the sent message. Field names MUST match the messages
  // schema (see 001_initial_schema.sql).
  // Interactive messages persist the body as content_text (so the
  // conversation-list preview reads sensibly) plus the full structured
  // payload so the thread can re-render the buttons / rows.
  const interactiveBody =
    messageType === 'interactive' ? interactivePayload!.body : null;

  // Meta accepted it, so from here on nothing turns this into a failure.
  const createdAt = new Date().toISOString();
  try {
    await storeSentMessage(accountId, {
      id: claim.id,
      created_at: createdAt,
      conversation_id: conversationId,
      sender_type: 'agent',
      sender_id: senderId ?? null,
      content_type: messageType,
      content_text: interactiveBody ?? contentText ?? null,
      media_url: mediaUrl || null,
      template_name: templateName || null,
      interactive_payload: messageType === 'interactive' ? interactivePayload : null,
      message_id: waMessageId,
      status: 'sent',
      reply_to_message_id: replyToMessageId || null,
    });
  } catch (err) {
    log.error('message.not_saved', { accountId, conversationId, wamid: waMessageId, error: err });
  }
  const result: SendMessageResult = { messageId: claim.id, createdAt, whatsappMessageId: waMessageId };
  await finishSend(claim.id, {
    status: 'done',
    whatsappMessageId: waMessageId,
    response: request?.respond(result),
  });

  const lastMessageText =
    messageType === 'interactive'
      ? interactivePayloadPreviewText(interactivePayload!)
      : contentText || `[${messageType}]`;

  await db
    .from('conversations')
    .update({
      last_message_text: lastMessageText,
      last_message_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', conversationId);

  // Pause any active Flow run for this contact — the agent stepping in
  // is the strongest "yield, human is here" signal. Best-effort.
  try {
    const { error: pauseErr } = await supabaseAdmin()
      .from('flow_runs')
      .update({
        status: 'paused_by_agent',
        ended_at: new Date().toISOString(),
        end_reason: 'agent_replied',
      })
      .eq('account_id', accountId)
      .eq('contact_id', contact.id)
      .eq('status', 'active');
    if (pauseErr) {
      log.error('flow.pause_failed', { accountId, conversationId, error: pauseErr });
    }
  } catch (err) {
    log.error('flow.pause_failed', { accountId, conversationId, error: err });
  }

  return result;
}

/** What to answer to a request that was already made once. */
async function repeatedSend(
  accountId: string,
  row: SendRequestRow,
  respond: (result: SendMessageResult) => StoredResponse
): Promise<SendMessageResult> {
  if (row.status === 'done' && row.response_status) {
    return {
      messageId: row.id,
      createdAt: row.created_at,
      whatsappMessageId: row.whatsapp_message_id ?? '',
      replay: { status: row.response_status, body: row.response },
    };
  }
  if (row.status === 'unconfirmed') throw unconfirmedError();

  // The first one was cut short. If it got to store the message, or to leave
  // it waiting to be stored, it went out.
  const { data: message, error } = await supabaseAdmin()
    .from('messages')
    .select('message_id, created_at')
    .eq('id', row.id)
    .maybeSingle();
  if (error) throw error;
  let whatsappMessageId = message?.message_id as string | undefined;
  let createdAt = message?.created_at as string | undefined;
  if (!whatsappMessageId) {
    const { data: waiting, error: jobError } = await supabaseAdmin()
      .from('background_jobs')
      .select('payload')
      .eq('account_id', accountId)
      .eq('kind', 'message.save')
      .eq('dedupe_key', row.id)
      .maybeSingle();
    if (jobError) throw jobError;
    const payload = waiting?.payload as { message_id?: string; created_at?: string } | undefined;
    whatsappMessageId = payload?.message_id;
    createdAt = payload?.created_at;
  }
  if (!whatsappMessageId) {
    await finishSend(row.id, { status: 'unconfirmed' });
    throw unconfirmedError();
  }
  const result = { messageId: row.id, createdAt: createdAt ?? row.created_at, whatsappMessageId };
  const replay = respond(result);
  await finishSend(row.id, { status: 'done', whatsappMessageId, response: replay });
  return { ...result, replay };
}
