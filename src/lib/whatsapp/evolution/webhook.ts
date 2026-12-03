// AG LABS: converts Evolution API webhook events into the shape of Meta's
// WhatsApp webhook, so the upstream processing (contacts, conversations,
// messages, media, automations, flows, AI) runs unchanged for Evolution
// accounts. See docs/aglabs/adr/0001-evolution-api-como-provedor.md.
import { isValidEvolutionInstanceName } from './provider';

// ── Media ids ──────────────────────────────────────────────────────

/**
 * Inbound Evolution media has no Meta media id, so we mint one that carries
 * the instance and the message id: `evo.<instance>.<messageId>`. Dots keep
 * it safe in URLs and storage paths. `getMediaUrl` in meta-api.ts resolves
 * it through the Evolution API with the account's own instance key, so an
 * id pointing at another account's instance is refused by Evolution.
 */
const MEDIA_ID = /^evo\.([a-z0-9][a-z0-9-]{2,62})\.([A-Za-z0-9_-]{1,128})$/;

export function evolutionMediaId(instance: string, messageId: string): string {
  const id = `evo.${instance}.${messageId}`;
  if (!MEDIA_ID.test(id)) throw new Error('Invalid Evolution media id parts');
  return id;
}

export function isEvolutionMediaId(
  mediaId: string | null | undefined
): boolean {
  return typeof mediaId === 'string' && MEDIA_ID.test(mediaId);
}

export function parseEvolutionMediaId(
  mediaId: string
): { instance: string; messageId: string } | null {
  const m = MEDIA_ID.exec(mediaId);
  return m ? { instance: m[1], messageId: m[2] } : null;
}

// ── Event envelope ─────────────────────────────────────────────────

export interface EvolutionWebhookPayload {
  event?: unknown;
  instance?: unknown;
  data?: unknown;
}

export type EvolutionEventName =
  | 'messages.upsert'
  | 'messages.update'
  | 'connection.update'
  | 'qrcode.updated'
  | 'other';

/** Accepts both `messages.upsert` and `MESSAGES_UPSERT` spellings. */
export function evolutionEventName(raw: unknown): EvolutionEventName {
  if (typeof raw !== 'string') return 'other';
  const name = raw.trim().toLowerCase().replace(/_/g, '.');
  switch (name) {
    case 'messages.upsert':
    case 'messages.update':
    case 'connection.update':
    case 'qrcode.updated':
      return name;
    default:
      return 'other';
  }
}

// ── Meta webhook shape (the subset processWebhook reads) ───────────

export interface MetaInboundMessage {
  id: string;
  from?: string;
  timestamp: string;
  type: string;
  text?: { body: string };
  image?: { id: string; mime_type: string; caption?: string };
  video?: { id: string; mime_type: string; caption?: string };
  document?: {
    id: string;
    mime_type: string;
    filename?: string;
    caption?: string;
  };
  audio?: { id: string; mime_type: string };
  sticker?: { id: string; mime_type: string };
  location?: {
    latitude: number;
    longitude: number;
    name?: string;
    address?: string;
  };
  reaction?: { message_id: string; emoji: string };
  interactive?: {
    type: 'button_reply' | 'list_reply';
    button_reply?: { id: string; title: string };
    list_reply?: { id: string; title: string; description?: string };
  };
  button?: { text?: string; payload?: string };
  context?: { id: string };
  errors?: Array<{ code: number; title: string; message?: string }>;
}

export interface MetaStatus {
  id: string;
  status: 'sent' | 'delivered' | 'read';
  timestamp: string;
  recipient_id: string;
}

/**
 * A message the business sent from the WhatsApp app on its own phone, in
 * the shape of Meta's coexistence `smb_message_echoes` webhook: `to` is
 * the customer.
 */
export interface MetaEchoMessage extends MetaInboundMessage {
  to: string;
}

export interface MetaWebhookBody {
  object: 'whatsapp_business_account';
  entry: Array<{
    id: string;
    changes: Array<{
      field: 'messages' | 'smb_message_echoes';
      value: {
        messaging_product: 'whatsapp';
        metadata: { display_phone_number: string; phone_number_id: string };
        contacts?: Array<{ profile: { name?: string }; wa_id: string }>;
        messages?: MetaInboundMessage[];
        message_echoes?: MetaEchoMessage[];
        statuses?: MetaStatus[];
      };
    }>;
  }>;
}

function wrap(
  phoneNumberId: string,
  value: Omit<
    MetaWebhookBody['entry'][number]['changes'][number]['value'],
    'messaging_product' | 'metadata'
  >,
  field: 'messages' | 'smb_message_echoes' = 'messages'
): MetaWebhookBody {
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: phoneNumberId,
        changes: [
          {
            field,
            value: {
              messaging_product: 'whatsapp',
              metadata: {
                display_phone_number: '',
                phone_number_id: phoneNumberId,
              },
              ...value,
            },
          },
        ],
      },
    ],
  };
}

// ── Helpers ────────────────────────────────────────────────────────

type Obj = Record<string, unknown>;

function obj(v: unknown): Obj | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null;
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v : null;
}

function list(v: unknown): Obj[] {
  if (Array.isArray(v)) return v.map(obj).filter((x): x is Obj => !!x);
  const one = obj(v);
  return one ? [one] : [];
}

/**
 * Phone digits of a one-to-one chat, or null for groups, broadcasts,
 * status, newsletters and LID-only senders without a phone fallback.
 */
export function phoneFromJid(
  remoteJid: unknown,
  remoteJidAlt?: unknown
): string | null {
  for (const candidate of [remoteJid, remoteJidAlt]) {
    const jid = str(candidate);
    if (!jid || !jid.endsWith('@s.whatsapp.net')) continue;
    const digits = jid.split('@')[0].split(':')[0].replace(/\D/g, '');
    if (digits.length >= 8 && digits.length <= 15) return digits;
  }
  return null;
}

function timestampOf(v: unknown): string {
  const n =
    typeof v === 'number'
      ? v
      : typeof v === 'string'
        ? Number(v)
        : typeof obj(v)?.low === 'number'
          ? (obj(v)!.low as number)
          : NaN;
  const seconds =
    Number.isFinite(n) && n > 0 ? Math.floor(n) : Date.now() / 1000;
  return String(Math.floor(seconds));
}

/** Unwraps ephemeral, view-once, caption-document and album-item containers. */
function unwrapContent(message: Obj | null): Obj | null {
  let m = message;
  for (let i = 0; i < 5 && m; i++) {
    const inner =
      obj(m.ephemeralMessage)?.message ??
      obj(m.viewOnceMessage)?.message ??
      obj(m.viewOnceMessageV2)?.message ??
      obj(m.viewOnceMessageV2Extension)?.message ??
      obj(m.documentWithCaptionMessage)?.message ??
      obj(m.associatedChildMessage)?.message;
    const next = obj(inner);
    if (!next) break;
    m = next;
  }
  return m;
}

/**
 * Messages with nothing to show in a chat: an album's header (its photos
 * arrive one by one), the "waiting for this message" placeholder, the
 * encrypted payloads of edits, poll votes and event replies, pins and
 * history notices. Stored, they became "unsupported" lines.
 */
const NOT_SHOWN = new Set([
  'albumMessage',
  'placeholderMessage',
  'secretEncryptedMessage',
  'encReactionMessage',
  'encEventResponseMessage',
  'pollUpdateMessage',
  'keepInChatMessage',
  'pinInChatMessage',
  'messageHistoryNotice',
  'messageHistoryBundle',
  'editedMessage',
  'callLogMesssage',
  'call',
]);

/** Content keys, minus the envelope fields WhatsApp attaches to any message. */
function contentKinds(content: Obj): string[] {
  return Object.keys(content).filter(
    (k) => k !== 'messageContextInfo' && k !== 'senderKeyDistributionMessage'
  );
}

function contextIdOf(content: Obj, data: Obj): string | null {
  for (const part of Object.values(content)) {
    const ctx = obj(obj(part)?.contextInfo);
    const id = str(ctx?.stanzaId);
    if (id) return id;
  }
  return str(obj(data.contextInfo)?.stanzaId);
}

function mime(v: unknown, fallback: string): string {
  return str(v)?.split(';')[0].trim() || fallback;
}

// ── messages.upsert ────────────────────────────────────────────────

const lines = (...parts: (string | null | undefined)[]) =>
  parts.filter((p): p is string => !!p && !!p.trim()).join('\n\n');

/** "Name · +55 64 99925-8504" from a vCard; null without a name or number. */
function contactLine(vcard: unknown, displayName: unknown): string | null {
  const card = str(vcard) ?? '';
  const name = str(displayName) ?? card.match(/^FN:(.+)$/m)?.[1]?.trim() ?? null;
  const phones = [...card.matchAll(/^(?:item\d+\.)?TEL[^:]*:(.+)$/gm)].map((m) => m[1].trim());
  const line = [name, ...phones].filter(Boolean).join(' · ');
  return line || null;
}

/**
 * The visible text of messages WhatsApp shows as text but Meta's inbound
 * types have no slot for: a business's template or interactive message
 * (buttons, lists), a reply to one, a shared contact, a poll, a payment
 * request, an event, a group invite, an animated sticker. Kept readable
 * instead of an "unsupported" line; buttons with links keep the link.
 */
function textOfRichContent(content: Obj): string | null {
  const template = obj(content.templateMessage);
  if (template) {
    const t =
      obj(template.hydratedTemplate) ??
      obj(template.hydratedFourRowTemplate) ??
      obj(template.fourRowTemplate);
    const buttons = list(t?.hydratedButtons).map((b) => {
      const url = obj(b.urlButton);
      if (url) return [str(url.displayText), str(url.url)].filter(Boolean).join(': ');
      return str(obj(b.quickReplyButton)?.displayText) ?? str(obj(b.callButton)?.displayText);
    });
    const body = t
      ? lines(str(t.hydratedTitleText), str(t.hydratedContentText), str(t.hydratedFooterText), buttons.filter(Boolean).join('\n'))
      : textOfRichContent(obj(template.interactiveMessageTemplate) ? { interactiveMessage: template.interactiveMessageTemplate } : {});
    if (body) return body;
  }
  const interactive = obj(content.interactiveMessage);
  if (interactive) {
    const body = lines(
      str(obj(interactive.header)?.title),
      str(obj(interactive.body)?.text),
      str(obj(interactive.footer)?.text)
    );
    if (body) return body;
  }
  const buttons = obj(content.buttonsMessage);
  if (buttons) {
    const body = lines(str(buttons.text), str(buttons.contentText), str(buttons.footerText));
    if (body) return body;
  }
  const listMsg = obj(content.listMessage);
  if (listMsg) {
    const body = lines(str(listMsg.title), str(listMsg.description), str(listMsg.footerText));
    if (body) return body;
  }
  const response = obj(content.interactiveResponseMessage);
  if (response) {
    const body = str(obj(response.body)?.text);
    if (body) return body;
  }
  const contact = obj(content.contactMessage);
  if (contact) {
    const line = contactLine(contact.vcard, contact.displayName);
    if (line) return `Contato: ${line}`;
  }
  const contacts = obj(content.contactsArrayMessage);
  if (contacts) {
    const all = list(contacts.contacts)
      .map((c) => contactLine(c.vcard, c.displayName))
      .filter((l): l is string => !!l);
    if (all.length) return `Contatos:\n${all.join('\n')}`;
  }
  const poll =
    obj(content.pollCreationMessage) ??
    obj(content.pollCreationMessageV2) ??
    obj(content.pollCreationMessageV3) ??
    obj(content.pollCreationMessageV5);
  if (poll) {
    const options = list(poll.options)
      .map((o) => str(o.optionName))
      .filter((o): o is string => !!o)
      .map((o) => `• ${o}`);
    return lines(`Enquete: ${str(poll.name) ?? ''}`.trim(), options.join('\n'));
  }
  const payment = obj(content.requestPaymentMessage);
  if (payment) {
    return str(obj(obj(payment.noteMessage)?.extendedTextMessage)?.text) ?? 'Pedido de pagamento';
  }
  const event = obj(content.eventMessage);
  if (event) {
    const body = lines(str(event.name) && `Evento: ${str(event.name)}`, str(event.description));
    if (body) return body;
  }
  const invite = obj(content.groupInviteMessage);
  if (invite) {
    return `Convite para o grupo ${str(invite.groupName) ?? ''}`.trim();
  }
  if (obj(content.lottieStickerMessage)) return 'Figurinha animada';
  return null;
}

function convertContent(
  content: Obj,
  instance: string,
  messageId: string
): Partial<MetaInboundMessage> {
  const mediaId = () => evolutionMediaId(instance, messageId);
  const text =
    str(content.conversation) ?? str(obj(content.extendedTextMessage)?.text);
  if (text) return { type: 'text', text: { body: text } };

  const image = obj(content.imageMessage);
  if (image) {
    return {
      type: 'image',
      image: {
        id: mediaId(),
        mime_type: mime(image.mimetype, 'image/jpeg'),
        ...(str(image.caption) ? { caption: str(image.caption)! } : {}),
      },
    };
  }
  const video = obj(content.videoMessage) ?? obj(content.ptvMessage);
  if (video) {
    return {
      type: 'video',
      video: {
        id: mediaId(),
        mime_type: mime(video.mimetype, 'video/mp4'),
        ...(str(video.caption) ? { caption: str(video.caption)! } : {}),
      },
    };
  }
  const audio = obj(content.audioMessage);
  if (audio) {
    return {
      type: 'audio',
      audio: { id: mediaId(), mime_type: mime(audio.mimetype, 'audio/ogg') },
    };
  }
  const doc = obj(content.documentMessage);
  if (doc) {
    return {
      type: 'document',
      document: {
        id: mediaId(),
        mime_type: mime(doc.mimetype, 'application/octet-stream'),
        ...(str(doc.fileName) ? { filename: str(doc.fileName)! } : {}),
        ...(str(doc.caption) ? { caption: str(doc.caption)! } : {}),
      },
    };
  }
  const sticker = obj(content.stickerMessage);
  if (sticker) {
    return {
      type: 'sticker',
      sticker: {
        id: mediaId(),
        mime_type: mime(sticker.mimetype, 'image/webp'),
      },
    };
  }
  const loc = obj(content.locationMessage) ?? obj(content.liveLocationMessage);
  if (
    loc &&
    typeof loc.degreesLatitude === 'number' &&
    typeof loc.degreesLongitude === 'number'
  ) {
    return {
      type: 'location',
      location: {
        latitude: loc.degreesLatitude,
        longitude: loc.degreesLongitude,
        ...(str(loc.name) ? { name: str(loc.name)! } : {}),
        ...(str(loc.address) ? { address: str(loc.address)! } : {}),
      },
    };
  }
  const reaction = obj(content.reactionMessage);
  const reactedId = str(obj(reaction?.key)?.id);
  if (reaction && reactedId) {
    return {
      type: 'reaction',
      reaction: {
        message_id: reactedId,
        emoji: typeof reaction.text === 'string' ? reaction.text : '',
      },
    };
  }
  const buttons = obj(content.buttonsResponseMessage);
  if (buttons && str(buttons.selectedButtonId)) {
    return {
      type: 'interactive',
      interactive: {
        type: 'button_reply',
        button_reply: {
          id: str(buttons.selectedButtonId)!,
          title: str(buttons.selectedDisplayText) ?? '',
        },
      },
    };
  }
  const listReply = obj(content.listResponseMessage);
  const rowId = str(obj(listReply?.singleSelectReply)?.selectedRowId);
  if (listReply && rowId) {
    return {
      type: 'interactive',
      interactive: {
        type: 'list_reply',
        list_reply: {
          id: rowId,
          title: str(listReply.title) ?? '',
          ...(str(listReply.description)
            ? { description: str(listReply.description)! }
            : {}),
        },
      },
    };
  }
  const templateReply = obj(content.templateButtonReplyMessage);
  if (templateReply && str(templateReply.selectedId)) {
    return {
      type: 'button',
      button: {
        text: str(templateReply.selectedDisplayText) ?? undefined,
        payload: str(templateReply.selectedId)!,
      },
    };
  }

  const shown = textOfRichContent(content);
  if (shown) return { type: 'text', text: { body: shown } };

  const kind = contentKinds(content)[0];
  return {
    type: 'unsupported',
    errors: [
      {
        code: 131051,
        title: 'Message type unknown',
        message: kind ? `Evolution message type: ${kind}` : undefined,
      },
    ],
  };
}

/**
 * One Meta webhook body per one-to-one message. A customer's message
 * becomes a regular inbound `messages` body. Our own (`fromMe`) message
 * becomes an `smb_message_echoes` body, like Meta's coexistence echo, so
 * what the business typed on its phone shows up in the thread; messages
 * the CRM itself sent are already stored and get deduplicated by id.
 * Groups, broadcasts, status updates, protocol messages and reactions we
 * sent are skipped.
 */
export function evolutionUpsertToMeta(
  data: unknown,
  instance: string,
  phoneNumberId: string
): MetaWebhookBody[] {
  if (!isValidEvolutionInstanceName(instance)) return [];
  const bodies: MetaWebhookBody[] = [];
  for (const item of list(obj(data)?.messages ?? data)) {
    const key = obj(item.key);
    const id = str(key?.id);
    if (!key || !id) continue;
    const fromMe = key.fromMe === true;
    const from = phoneFromJid(key.remoteJid, key.remoteJidAlt ?? key.senderPn);
    if (!from) {
      // A private chat known only by its LID can't become a contact (we key
      // contacts by phone). Rare with current Evolution, so make it visible.
      if (str(key.remoteJid)?.endsWith('@lid')) {
        console.warn(`[evolution-webhook] ${instance}: skipped message ${id} from a LID without phone number`);
      }
      continue;
    }

    const content = unwrapContent(obj(item.message));
    const kinds = content ? contentKinds(content) : [];
    if (!content || content.protocolMessage || !kinds.length || kinds.every((k) => NOT_SHOWN.has(k))) {
      continue;
    }

    let converted: Partial<MetaInboundMessage>;
    try {
      converted = convertContent(content, instance, id);
    } catch {
      continue; // message id unusable as a media id; nothing safe to store
    }
    const contextId = contextIdOf(content, item);
    const message: MetaInboundMessage = {
      id,
      from,
      timestamp: timestampOf(item.messageTimestamp),
      type: 'unsupported',
      ...converted,
      ...(contextId && converted.type !== 'reaction'
        ? { context: { id: contextId } }
        : {}),
    } as MetaInboundMessage;

    if (fromMe) {
      if (message.type === 'reaction') continue;
      const { from: _business, ...rest } = message;
      void _business;
      bodies.push(
        wrap(
          phoneNumberId,
          { message_echoes: [{ ...rest, from: '', to: from }] },
          'smb_message_echoes'
        )
      );
      continue;
    }

    const name = str(item.pushName);
    bodies.push(
      wrap(phoneNumberId, {
        contacts: [{ profile: name ? { name } : {}, wa_id: from }],
        messages: [message],
      })
    );
  }
  return bodies;
}

// ── messages.update ────────────────────────────────────────────────

const STATUS_MAP: Record<string, MetaStatus['status']> = {
  SERVER_ACK: 'sent',
  DELIVERY_ACK: 'delivered',
  READ: 'read',
  PLAYED: 'read',
};

/** Delivery/read receipts for messages we sent. */
export function evolutionUpdateToMeta(
  data: unknown,
  phoneNumberId: string
): MetaWebhookBody | null {
  const statuses: MetaStatus[] = [];
  for (const item of list(data)) {
    const key = obj(item.key);
    const id = str(item.keyId) ?? str(key?.id);
    const fromMe = item.fromMe ?? key?.fromMe;
    const status = STATUS_MAP[String(item.status ?? '').toUpperCase()];
    if (!id || fromMe !== true || !status) continue;
    const recipient = phoneFromJid(item.remoteJid ?? key?.remoteJid) ?? '';
    statuses.push({
      id,
      status,
      timestamp: timestampOf(item.messageTimestamp ?? item.timestamp),
      recipient_id: recipient,
    });
  }
  return statuses.length ? wrap(phoneNumberId, { statuses }) : null;
}

// ── connection.update ──────────────────────────────────────────────

export interface EvolutionConnectionUpdate {
  state: 'open' | 'connecting' | 'close';
  /** Linked phone number, digits only, when connected. */
  phone: string | null;
  profileName: string | null;
}

export function evolutionConnectionUpdate(
  data: unknown
): EvolutionConnectionUpdate | null {
  const d = obj(data);
  const raw = str(d?.state) ?? str(d?.status);
  if (!raw) return null;
  const state = raw === 'open' || raw === 'connecting' ? raw : 'close';
  return {
    state,
    phone: phoneFromJid(d?.wuid),
    profileName: str(d?.profileName),
  };
}
