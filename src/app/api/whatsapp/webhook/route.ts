import { NextResponse, after } from 'next/server';
import { AccountConflictError } from '@/lib/db/repositories/account-errors';
import {
  findBroadcastRecipientsByWamid,
  findLatestBroadcastRecipientForContact,
  transitionBroadcastRecipientStatus,
} from '@/lib/db/repositories/broadcast.repo';
import {
  captureReferralSourceAtomic,
  createContact,
  findContactByPhone,
  findContactByWaUserId,
  updateContact,
  type ContactDto,
} from '@/lib/db/repositories/contact.repo';
import {
  bufferPendingMessageStatus,
  bumpConversationOnInbound,
  claimFirstInboundAt,
  findOrCreateConversation,
  getMessageByWamid,
  insertInboundMessageIdempotent,
  removeMessageReaction,
  reopenClosedConversation,
  updateMessageStatusByWamid,
  upsertMessageReaction,
} from '@/lib/db/repositories/inbox.repo';
import {
  findWhatsappConfigsByPhoneNumberId,
  listAllWhatsappConfigsForVerify,
  upgradeWhatsappVerifyToken,
} from '@/lib/db/repositories/whatsapp.repo';
import { publishRealtimeEvent } from '@/lib/realtime/bus';
import { createCloudinaryMirrorStorage } from '@/lib/storage/cloudinary-mirror';
import { allowedPredecessors, isRecipientStatus } from '@/lib/broadcast-status';
import { parseReferral, referralReceivedAt } from '@/lib/contacts/referral-source';
import { decrypt, encrypt, isLegacyFormat } from '@/lib/whatsapp/encryption';
import { markRegisteredFromInbound } from '@/lib/whatsapp/registration-from-inbound';
import { getMediaUrl } from '@/lib/whatsapp/meta-api';
import { mirrorInboundMedia } from '@/lib/whatsapp/mirror-inbound-media';
import { normalizePhone } from '@/lib/whatsapp/phone-utils';
import {
  hasUsableIdentity,
  identityDisplayName,
  isPlaceholderContactName,
  resolveInboundIdentity,
  type WaContactPayload,
  type WaIdentity,
} from '@/lib/whatsapp/wa-identity';
import {
  verifyMetaWebhookSignature,
  verifyTokenMatches,
  type WebhookSigner,
} from '@/lib/whatsapp/webhook-signature';
import { isSignedByAccountApp } from '@/lib/whatsapp/app-binding';
import { readCappedBody } from '@/lib/whatsapp/webhook-body';
import {
  resumeAwaitingReply,
  runAutomationsForTrigger,
} from '@/lib/automations/engine';
import { dispatchInboundToFlows } from '@/lib/flows/engine';
import { dispatchInboundToAiReply } from '@/lib/ai/auto-reply';
import { dispatchAccountWebhookEvent } from '@/lib/webhooks/deliver';
import {
  handleTemplateWebhookChange,
  isTemplateWebhookField,
} from '@/lib/whatsapp/template-webhook';
import { isReplyAttributable } from '@/lib/whatsapp/broadcast-recipient-webhook';

export const maxDuration = 60;

interface MetaError {
  code: number;
  title: string;
  message?: string;
  error_data?: { details?: string };
  href?: string;
}

interface WhatsAppMessage {
  id: string;
  from?: string;
  from_user_id?: string;
  from_parent_user_id?: string;
  timestamp: string;
  type: string;
  text?: { body: string };
  image?: { id: string; mime_type: string; caption?: string };
  video?: { id: string; mime_type: string; caption?: string };
  document?: { id: string; mime_type: string; filename?: string; caption?: string };
  audio?: { id: string; mime_type: string };
  sticker?: { id: string; mime_type: string };
  location?: { latitude: number; longitude: number; name?: string; address?: string };
  reaction?: { message_id: string; emoji: string };
  interactive?: {
    type: 'button_reply' | 'list_reply';
    button_reply?: { id: string; title: string };
    list_reply?: { id: string; title: string; description?: string };
  };
  button?: { text?: string; payload?: string };
  context?: { id: string };
  errors?: MetaError[];
  referral?: unknown;
}

interface WhatsAppWebhookEntry {
  id: string;
  changes: Array<{
    value: {
      messaging_product: string;
      metadata: {
        display_phone_number: string;
        phone_number_id: string;
      };
      contacts?: Array<{
        profile: { name?: string; username?: string };
        wa_id?: string;
        user_id?: string;
        parent_user_id?: string;
      }>;
      messages?: WhatsAppMessage[];
      statuses?: Array<{
        id: string;
        status: string;
        timestamp: string;
        recipient_id: string;
        errors?: MetaError[];
      }>;
    };
    field: string;
  }>;
}

const VALID_MSG_STATUSES = new Set(['sending', 'sent', 'delivered', 'read', 'failed']);

// GET - Webhook verification
export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const mode = searchParams.get('hub.mode');
    const challenge = searchParams.get('hub.challenge');
    const verifyToken = searchParams.get('hub.verify_token');

    if (mode !== 'subscribe' || !challenge || !verifyToken) {
      return NextResponse.json(
        { error: 'Missing verification parameters' },
        { status: 400 },
      );
    }

    const configs = await listAllWhatsappConfigsForVerify();
    let matchedConfig: {
      id: string;
      account_id: string;
      verify_token: string | null;
    } | null = null;

    for (const config of configs) {
      if (!config.verify_token) continue;
      try {
        if (verifyTokenMatches(decrypt(config.verify_token), verifyToken)) {
          matchedConfig = config;
          break;
        }
      } catch {
        // Malformed / wrong-key token row — skip and keep checking.
      }
    }

    if (matchedConfig) {
      if (matchedConfig.verify_token && isLegacyFormat(matchedConfig.verify_token)) {
        void upgradeWhatsappVerifyToken(
          matchedConfig.account_id,
          matchedConfig.id,
          encrypt(verifyToken),
        ).catch((err) => {
          console.warn(
            '[webhook] verify_token GCM upgrade failed:',
            err instanceof Error ? err.message : err,
          );
        });
      }
      return new Response(challenge, {
        status: 200,
        headers: { 'Content-Type': 'text/plain' },
      });
    }

    return NextResponse.json(
      { error: 'Verification token mismatch' },
      { status: 403 },
    );
  } catch (error) {
    console.error('Error in webhook GET verification:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 },
    );
  }
}

// POST - Receive messages
export async function POST(request: Request) {
  const rawBody = await readCappedBody(request);
  if (rawBody === null) {
    console.warn('[webhook] rejected oversized payload');
    return NextResponse.json({ error: 'Payload too large' }, { status: 413 });
  }
  const signature = request.headers.get('x-hub-signature-256');

  const signer = verifyMetaWebhookSignature(rawBody, signature);
  if (!signer) {
    console.warn('[webhook] rejected request with invalid signature');
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  let body: { entry?: WhatsAppWebhookEntry[] };
  try {
    body = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  after(async () => {
    try {
      await processWebhook(body, signer);
    } catch (error) {
      console.error('Error processing webhook:', error);
    }
  });

  return NextResponse.json({ status: 'received' }, { status: 200 });
}

async function resolveAccountForPhoneNumber(
  phoneNumberId: string | undefined,
  signer: WebhookSigner,
): Promise<string | null> {
  if (!phoneNumberId) return null;
  let configs;
  try {
    configs = await findWhatsappConfigsByPhoneNumberId(phoneNumberId);
  } catch (err) {
    console.error('Error resolving account for status update:', phoneNumberId, err);
    return null;
  }
  if (configs.length !== 1) {
    console.error(
      `Status update for phone_number_id ${phoneNumberId} matched ${configs.length} configs; statuses skipped`,
    );
    return null;
  }
  const config = configs[0];
  if (!(await isSignedByAccountApp(config, signer))) return null;
  return config.account_id;
}

function metaTimestampToDate(timestamp: string): Date {
  const seconds = Number.parseInt(timestamp, 10);
  return Number.isFinite(seconds) ? new Date(seconds * 1000) : new Date();
}

async function processWebhook(
  body: { entry?: WhatsAppWebhookEntry[] },
  signer: WebhookSigner,
) {
  if (!body.entry) return;

  for (const entry of body.entry) {
    for (const change of entry.changes) {
      if (isTemplateWebhookField(change.field)) {
        await handleTemplateWebhookChange({
          field: change.field,
          value: change.value as unknown,
          wabaId: entry.id,
          signer,
        });
        continue;
      }

      const value = change.value;

      if (value.statuses) {
        const statusAccountId = await resolveAccountForPhoneNumber(
          value.metadata?.phone_number_id,
          signer,
        );
        for (const status of value.statuses) {
          await handleStatusUpdate(status, statusAccountId);
        }
      }

      if (!value.messages || !value.contacts) continue;

      const phoneNumberId = value.metadata.phone_number_id;
      let configRows;
      try {
        configRows = await findWhatsappConfigsByPhoneNumberId(phoneNumberId);
      } catch (err) {
        console.error(
          'Error fetching whatsapp_config for phone_number_id:',
          phoneNumberId,
          err,
        );
        continue;
      }

      if (configRows.length === 0) {
        console.error('No config found for phone_number_id:', phoneNumberId);
        continue;
      }

      if (configRows.length > 1) {
        console.error(
          `Multiple configs (${configRows.length}) found for phone_number_id:`,
          phoneNumberId,
          '— inbound message dropped.',
        );
        continue;
      }

      const config = configRows[0];
      if (!(await isSignedByAccountApp(config, signer))) continue;

      if (!config.registered_at) {
        await markRegisteredFromInbound(config.account_id, config.id);
      }

      const decryptedAccessToken = decrypt(config.access_token);

      for (let i = 0; i < value.messages.length; i++) {
        const message = value.messages[i];
        const contact = value.contacts[i] || value.contacts[0];

        await processMessage(
          message,
          contact,
          config.account_id,
          config.user_id,
          decryptedAccessToken,
          config.mirror_inbound_media !== false,
        );
      }
    }
  }
}

async function handleStatusUpdate(
  status: {
    id: string;
    status: string;
    timestamp: string;
    recipient_id: string;
    errors?: MetaError[];
  },
  accountId: string | null,
) {
  const failure =
    status.status === 'failed' && status.errors?.[0]
      ? {
          code: status.errors[0].code,
          title: status.errors[0].title,
          details: status.errors[0].error_data?.details ?? null,
        }
      : null;

  if (failure) {
    console.warn(
      `WhatsApp message ${status.id} failed: [${failure.code}] ${failure.title}` +
        (failure.details ? ` — ${failure.details}` : ''),
    );
  }

  if (!accountId) return;

  const occurredAt = metaTimestampToDate(status.timestamp);
  let advancedMessage: Awaited<ReturnType<typeof updateMessageStatusByWamid>> = null;

  if (VALID_MSG_STATUSES.has(status.status)) {
    const existing = await getMessageByWamid(accountId, status.id);
    if (!existing) {
      // Buffer status that arrived before the outbound message row committed.
      await bufferPendingMessageStatus(accountId, {
        wamid: status.id,
        status: status.status,
        errorCode: failure?.code ?? null,
        errorTitle: failure?.title ?? null,
        errorDetails: failure?.details ?? null,
        statusAt: occurredAt,
      });
    } else {
      const updated = await updateMessageStatusByWamid(
        accountId,
        status.id,
        status.status as 'sending' | 'sent' | 'delivered' | 'read' | 'failed',
        failure ?? undefined,
      );
      if (updated && updated.status !== existing.status) {
        advancedMessage = updated;
        publishRealtimeEvent({
          accountId,
          table: 'messages',
          eventType: 'UPDATE',
          new: updated as unknown as Record<string, unknown>,
        });
      }
    }
  }

  // Mirror onto broadcast_recipients transactionally.
  if (isRecipientStatus(status.status)) {
    const predecessors = allowedPredecessors(status.status);
    if (predecessors.length > 0) {
      const recipients = await findBroadcastRecipientsByWamid(accountId, status.id);
      for (const r of recipients) {
        if (!predecessors.includes(r.status)) continue;
        await transitionBroadcastRecipientStatus(
          accountId,
          r.id,
          status.status as 'sent' | 'delivered' | 'read' | 'replied' | 'failed',
          {
            at: occurredAt,
            errorMessage: failure
              ? `[${failure.code}] ${failure.title}${failure.details ? `: ${failure.details}` : ''}`
              : undefined,
          },
        );
      }
    }
  }

  if (advancedMessage) {
    await dispatchAccountWebhookEvent(accountId, 'message.status_updated', {
      whatsapp_message_id: status.id,
      conversation_id: advancedMessage.conversation_id,
      status: status.status,
    });
  }
}

async function flagBroadcastReplyIfAny(accountId: string, contactId: string) {
  try {
    const latest = await findLatestBroadcastRecipientForContact(accountId, contactId);
    if (!latest || !isReplyAttributable(latest, new Date())) return;
    await transitionBroadcastRecipientStatus(accountId, latest.id, 'replied');
  } catch (err) {
    console.error('flagBroadcastReplyIfAny failed:', err);
  }
}

async function handleReaction(
  accountId: string,
  message: WhatsAppMessage,
  conversationId: string,
  contactId: string,
) {
  const reaction = message.reaction;
  if (!reaction?.message_id) return;

  const target = await getMessageByWamid(accountId, reaction.message_id);
  if (!target || target.conversation_id !== conversationId) {
    console.warn(
      '[webhook] reaction target message not found; skipping',
      reaction.message_id,
    );
    return;
  }

  if (!reaction.emoji) {
    const removed = await removeMessageReaction(
      accountId,
      target.id,
      'customer',
      contactId,
    );
    if (removed) {
      publishRealtimeEvent({
        accountId,
        table: 'message_reactions',
        eventType: 'DELETE',
        old: {
          message_id: target.id,
          conversation_id: conversationId,
          actor_type: 'customer',
          actor_id: contactId,
        },
      });
    }
    return;
  }

  const saved = await upsertMessageReaction(accountId, {
    messageId: target.id,
    conversationId,
    actorType: 'customer',
    actorId: contactId,
    emoji: reaction.emoji,
  });
  publishRealtimeEvent({
    accountId,
    table: 'message_reactions',
    eventType: 'INSERT',
    new: saved as unknown as Record<string, unknown>,
  });
}

async function processMessage(
  message: WhatsAppMessage,
  contact: WaContactPayload | undefined,
  accountId: string,
  configOwnerUserId: string,
  accessToken: string,
  mirrorMedia: boolean,
) {
  const identity = resolveInboundIdentity(message, contact);
  if (!hasUsableIdentity(identity)) {
    console.error(
      '[webhook] inbound message carries neither a phone number nor a BSUID; skipping:',
      message.id,
    );
    return;
  }

  const contactOutcome = await findOrCreateContactMongo(
    accountId,
    configOwnerUserId,
    identity,
  );
  if (!contactOutcome) return;
  const contactRecord = contactOutcome.contact;

  if (message.referral && !contactRecord.referral_source) {
    const parsed = parseReferral(message.referral);
    if (parsed) {
      await captureReferralSourceAtomic(
        accountId,
        contactRecord.id,
        parsed as unknown as Record<string, unknown>,
        new Date(referralReceivedAt(message.timestamp)),
      );
    }
  }

  const convResult = await findOrCreateConversation(
    accountId,
    configOwnerUserId,
    contactRecord.id,
  );
  const conversation = convResult.conversation;

  if (convResult.created) {
    publishRealtimeEvent({
      accountId,
      table: 'conversations',
      eventType: 'INSERT',
      new: conversation as unknown as Record<string, unknown>,
    });
    await dispatchAccountWebhookEvent(accountId, 'conversation.created', {
      conversation_id: conversation.id,
      contact_id: contactRecord.id,
    });
  }

  if (message.type === 'reaction') {
    await handleReaction(accountId, message, conversation.id, contactRecord.id);
    return;
  }

  const {
    contentText,
    mediaUrl,
    mediaType,
    interactiveReplyId,
    errorCode,
    errorTitle,
    errorDetails,
  } = await parseMessageContent(
    message,
    accessToken,
    mirrorMedia ? { accountId, userId: configOwnerUserId } : null,
  );

  let replyToInternalId: string | null = null;
  if (message.context?.id) {
    const parent = await getMessageByWamid(accountId, message.context.id);
    if (parent && parent.conversation_id === conversation.id) {
      replyToInternalId = parent.id;
    } else {
      console.warn('[webhook] reply context parent not found:', message.context.id);
    }
  }

  const ALLOWED_CONTENT_TYPES = new Set([
    'text',
    'image',
    'document',
    'audio',
    'video',
    'location',
    'template',
    'interactive',
  ]);
  const contentType = (
    ALLOWED_CONTENT_TYPES.has(message.type)
      ? message.type
      : message.type === 'sticker'
        ? 'image'
        : message.type === 'button'
          ? 'interactive'
          : 'text'
  ) as
    | 'text'
    | 'image'
    | 'document'
    | 'audio'
    | 'video'
    | 'location'
    | 'template'
    | 'interactive';

  const receivedAtDate = metaTimestampToDate(message.timestamp);

  let inserted;
  try {
    inserted = await insertInboundMessageIdempotent(accountId, {
      conversationId: conversation.id,
      contentType,
      contentText,
      mediaUrl,
      mediaType,
      messageId: message.id,
      replyToMessageId: replyToInternalId,
      interactiveReplyId,
      errorCode,
      errorTitle,
      errorDetails,
      createdAt: receivedAtDate,
    });
  } catch (err) {
    console.error('Error inserting message:', err);
    return;
  }

  if (!inserted.created) {
    console.info(
      '[webhook] duplicate inbound message ignored (idempotent replay):',
      message.id,
    );
    return;
  }

  const isFirstInboundMessage = await claimFirstInboundAt(
    accountId,
    conversation.id,
    receivedAtDate,
  );

  const bumped = await bumpConversationOnInbound(
    accountId,
    conversation.id,
    contentText || `[${message.type}]`,
    receivedAtDate,
  );

  const reopened = await reopenClosedConversation(accountId, conversation.id);

  // Publish SSE strictly AFTER all DB writes commit.
  publishRealtimeEvent({
    accountId,
    table: 'messages',
    eventType: 'INSERT',
    new: inserted.message as unknown as Record<string, unknown>,
  });
  if (bumped) {
    publishRealtimeEvent({
      accountId,
      table: 'conversations',
      eventType: 'UPDATE',
      new: {
        ...bumped,
        ...(reopened ? { status: 'open', closed_at: null } : {}),
      } as unknown as Record<string, unknown>,
    });
  }

  await flagBroadcastReplyIfAny(accountId, contactRecord.id);

  const flowResult = await dispatchInboundToFlows({
    accountId,
    userId: configOwnerUserId,
    contactId: contactRecord.id,
    conversationId: conversation.id,
    message: interactiveReplyId
      ? {
          kind: 'interactive_reply',
          reply_id: interactiveReplyId,
          reply_title: contentText ?? '',
          meta_message_id: message.id,
        }
      : {
          kind: 'text',
          text: contentText ?? message.text?.body ?? '',
          meta_message_id: message.id,
        },
    isFirstInboundMessage,
  });
  const flowConsumed = flowResult.consumed;

  const inboundText = contentText ?? message.text?.body ?? '';
  const automationConsumed = flowConsumed
    ? false
    : await resumeAwaitingReply({
        accountId,
        contactId: contactRecord.id,
        context: {
          message_text: inboundText,
          conversation_id: conversation.id,
          interactive_reply_id: interactiveReplyId ?? undefined,
        },
      });
  const contentConsumed = flowConsumed || automationConsumed;

  const automationTriggers: (
    | 'new_contact_created'
    | 'first_inbound_message'
    | 'new_message_received'
    | 'keyword_match'
    | 'interactive_reply'
  )[] = [];
  if (!contentConsumed) {
    automationTriggers.push('new_message_received', 'keyword_match');
    if (interactiveReplyId) automationTriggers.push('interactive_reply');
  }
  if (contactOutcome.wasCreated) automationTriggers.unshift('new_contact_created');
  if (isFirstInboundMessage) automationTriggers.unshift('first_inbound_message');

  for (const triggerType of automationTriggers) {
    await runAutomationsForTrigger({
      accountId,
      triggerType,
      contactId: contactRecord.id,
      context: {
        message_text: inboundText,
        conversation_id: conversation.id,
        interactive_reply_id: interactiveReplyId ?? undefined,
      },
    }).catch((err) => console.error('[automations] dispatch failed:', err));
  }

  if (!contentConsumed && !interactiveReplyId && inboundText.trim()) {
    await dispatchInboundToAiReply({
      accountId,
      conversationId: conversation.id,
      contactId: contactRecord.id,
      configOwnerUserId,
      inboundMessageId: message.id,
    });
  }

  await dispatchAccountWebhookEvent(accountId, 'message.received', {
    conversation_id: conversation.id,
    contact_id: contactRecord.id,
    whatsapp_message_id: message.id,
    content_type: contentType,
    text: contentText,
  });
}

async function parseMessageContent(
  message: WhatsAppMessage,
  accessToken: string,
  mirror: { accountId: string; userId: string } | null,
): Promise<{
  contentText: string | null;
  mediaUrl: string | null;
  mediaType: string | null;
  interactiveReplyId: string | null;
  errorCode: number | null;
  errorTitle: string | null;
  errorDetails: string | null;
}> {
  const verifyAndBuildUrl = async (
    mediaId: string,
    fileName?: string | null,
  ): Promise<string | null> => {
    try {
      const info = await getMediaUrl({ mediaId, accessToken });

      if (mirror) {
        const mirrored = await mirrorInboundMedia({
          storage: createCloudinaryMirrorStorage(mirror.accountId, mirror.userId),
          accountId: mirror.accountId,
          mediaId,
          downloadUrl: info.url,
          accessToken,
          mimeType: info.mimeType,
          fileSize: info.fileSize,
          fileName,
          messageTimestamp: message.timestamp,
        });
        if (mirrored) return mirrored;
      }

      return `/api/whatsapp/media/${mediaId}`;
    } catch (error) {
      console.error(
        `Failed to verify media ${mediaId} with Meta:`,
        error instanceof Error ? error.message : error,
      );
      return null;
    }
  };

  const empty = {
    contentText: null as string | null,
    mediaUrl: null as string | null,
    mediaType: null as string | null,
    interactiveReplyId: null as string | null,
    errorCode: null as number | null,
    errorTitle: null as string | null,
    errorDetails: null as string | null,
  };

  switch (message.type) {
    case 'text':
      return { ...empty, contentText: message.text?.body || null };
    case 'image':
      if (message.image?.id) {
        return {
          ...empty,
          contentText: message.image.caption || null,
          mediaUrl: await verifyAndBuildUrl(message.image.id),
          mediaType: message.image.mime_type,
        };
      }
      return empty;
    case 'video':
      if (message.video?.id) {
        return {
          ...empty,
          contentText: message.video.caption || null,
          mediaUrl: await verifyAndBuildUrl(message.video.id),
          mediaType: message.video.mime_type,
        };
      }
      return empty;
    case 'document':
      if (message.document?.id) {
        return {
          ...empty,
          contentText: message.document.caption || message.document.filename || null,
          mediaUrl: await verifyAndBuildUrl(
            message.document.id,
            message.document.filename,
          ),
          mediaType: message.document.mime_type,
        };
      }
      return empty;
    case 'audio':
      if (message.audio?.id) {
        return {
          ...empty,
          mediaUrl: await verifyAndBuildUrl(message.audio.id),
          mediaType: message.audio.mime_type,
        };
      }
      return empty;
    case 'sticker':
      if (message.sticker?.id) {
        return {
          ...empty,
          mediaUrl: await verifyAndBuildUrl(message.sticker.id),
          mediaType: message.sticker.mime_type,
        };
      }
      return empty;
    case 'location':
      if (message.location) {
        const loc = message.location;
        return {
          ...empty,
          contentText: [loc.name, loc.address, `${loc.latitude},${loc.longitude}`]
            .filter(Boolean)
            .join(' - '),
        };
      }
      return empty;
    case 'reaction':
      return { ...empty, contentText: message.reaction?.emoji || null };
    case 'interactive': {
      const reply =
        message.interactive?.button_reply ?? message.interactive?.list_reply;
      if (reply?.id) {
        return {
          ...empty,
          contentText: reply.title || reply.id,
          interactiveReplyId: reply.id,
        };
      }
      return { ...empty, contentText: '[Interactive reply]' };
    }
    case 'button': {
      const payload = message.button?.payload || null;
      const label = message.button?.text || null;
      return {
        ...empty,
        contentText: label || payload,
        interactiveReplyId: payload || label,
      };
    }
    default: {
      const reason = message.errors?.[0];
      const detail =
        reason?.error_data?.details || reason?.message || reason?.title;
      return {
        ...empty,
        contentText: detail
          ? `[Unsupported message type: ${message.type} — ${detail}]`
          : `[Unsupported message type: ${message.type}]`,
        errorCode: reason?.code ?? null,
        errorTitle: reason?.title ?? null,
        errorDetails: reason?.error_data?.details ?? reason?.message ?? null,
      };
    }
  }
}

function contactIdentityPatch(
  existing: ContactDto,
  identity: WaIdentity,
): {
  name?: string | null;
  waUserId?: string | null;
  waParentUserId?: string | null;
  waUsername?: string | null;
  phone?: string;
} | null {
  const patch: {
    name?: string | null;
    waUserId?: string | null;
    waParentUserId?: string | null;
    waUsername?: string | null;
    phone?: string;
  } = {};

  const name = identity.name || identity.waUsername;
  if (name && name !== existing.name && isPlaceholderContactName(existing)) {
    patch.name = name;
  }
  if (identity.waUserId && identity.waUserId !== existing.wa_user_id) {
    patch.waUserId = identity.waUserId;
  }
  if (
    identity.waParentUserId &&
    identity.waParentUserId !== existing.wa_parent_user_id
  ) {
    patch.waParentUserId = identity.waParentUserId;
  }
  if (identity.waUsername && identity.waUsername !== existing.wa_username) {
    patch.waUsername = identity.waUsername;
  }
  if (identity.phone && !normalizePhone(existing.phone ?? '')) {
    patch.phone = identity.phone;
  }

  return Object.keys(patch).length > 0 ? patch : null;
}

async function findOrCreateContactMongo(
  accountId: string,
  configOwnerUserId: string,
  identity: WaIdentity,
): Promise<{ contact: ContactDto; wasCreated: boolean } | null> {
  let existing: ContactDto | null = identity.waUserId
    ? await findContactByWaUserId(accountId, identity.waUserId)
    : null;

  if (!existing && identity.phone) {
    existing = await findContactByPhone(accountId, identity.phone);
  }

  if (existing) {
    const patch = contactIdentityPatch(existing, identity);
    if (patch) {
      try {
        const updated = await updateContact(accountId, existing.id, patch);
        if (updated) existing = updated;
      } catch (err) {
        console.error(
          '[webhook] contact identity backfill failed:',
          err instanceof Error ? err.message : err,
        );
      }
    }
    return { contact: existing, wasCreated: false };
  }

  try {
    const created = await createContact(accountId, configOwnerUserId, {
      phone: identity.phone,
      name: identityDisplayName(identity),
      waUserId: identity.waUserId,
      waParentUserId: identity.waParentUserId,
      waUsername: identity.waUsername,
    });
    return { contact: created, wasCreated: true };
  } catch (err) {
    if (err instanceof AccountConflictError) {
      const raced = identity.waUserId
        ? await findContactByWaUserId(accountId, identity.waUserId)
        : null;
      if (raced) return { contact: raced, wasCreated: false };
      if (identity.phone) {
        const racedByPhone = await findContactByPhone(accountId, identity.phone);
        if (racedByPhone) return { contact: racedByPhone, wasCreated: false };
      }
    }
    console.error('Error creating contact:', err);
    return null;
  }
}
