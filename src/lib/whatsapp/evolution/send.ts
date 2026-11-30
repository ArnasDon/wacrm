// AG LABS: outbound messages for Evolution accounts. Each sender in
// meta-api.ts has a one-line guard that routes `evo:` phone number ids here,
// so the inbox, automations, flows, AI replies and broadcasts send through
// Evolution without changes. See docs/aglabs/adr/0001.
import {
  evolutionClientFromEnv,
  type EvolutionClient,
  type EvolutionMediaKind,
} from './client';
import { evolutionInstanceFromPhoneNumberId } from './provider';

export interface EvolutionSendResult {
  messageId: string;
}

interface Base {
  phoneNumberId: string;
  accessToken: string;
}

function target(
  phoneNumberId: string,
  client: EvolutionClient | null
): { instance: string; client: EvolutionClient } {
  const instance = evolutionInstanceFromPhoneNumberId(phoneNumberId);
  if (!instance) throw new Error('Invalid Evolution phone number id');
  if (!client) throw new Error('Evolution API is not configured');
  return { instance, client };
}

export async function evolutionSendText(
  args: Base & { to: string; text: string; contextMessageId?: string },
  client: EvolutionClient | null = evolutionClientFromEnv()
): Promise<EvolutionSendResult> {
  const t = target(args.phoneNumberId, client);
  const res = await t.client.sendText(t.instance, args.accessToken, {
    to: args.to,
    text: args.text,
    quotedMessageId: args.contextMessageId,
  });
  return { messageId: res.messageId };
}

export async function evolutionSendMedia(
  args: Base & {
    to: string;
    kind: EvolutionMediaKind;
    link: string;
    caption?: string;
    filename?: string;
    contextMessageId?: string;
  },
  client: EvolutionClient | null = evolutionClientFromEnv()
): Promise<EvolutionSendResult> {
  const t = target(args.phoneNumberId, client);
  const res = await t.client.sendMedia(t.instance, args.accessToken, {
    to: args.to,
    kind: args.kind,
    media: args.link,
    caption: args.kind === 'audio' ? undefined : args.caption,
    fileName: args.filename,
    quotedMessageId: args.contextMessageId,
  });
  return { messageId: res.messageId };
}

/**
 * Reactions from the inbox target the customer's messages, so the key is
 * built with `fromMe: false`.
 */
export async function evolutionSendReaction(
  args: Base & { to: string; targetMessageId: string; emoji: string },
  client: EvolutionClient | null = evolutionClientFromEnv()
): Promise<EvolutionSendResult> {
  const t = target(args.phoneNumberId, client);
  const digits = args.to.replace(/\D/g, '');
  const res = await t.client.sendReaction(t.instance, args.accessToken, {
    remoteJid: `${digits}@s.whatsapp.net`,
    messageId: args.targetMessageId,
    fromMe: false,
    emoji: args.emoji,
  });
  return { messageId: res.messageId };
}

/**
 * Meta's typing indicator is keyed by the inbound message id, which does
 * not identify the chat on Evolution. It is cosmetic, so it is skipped.
 */
export async function evolutionSendTyping(): Promise<void> {}

const NUMBER_EMOJI = [
  '1️⃣',
  '2️⃣',
  '3️⃣',
  '4️⃣',
  '5️⃣',
  '6️⃣',
  '7️⃣',
  '8️⃣',
  '9️⃣',
  '🔟',
];

/**
 * Interactive buttons and lists are not reliably delivered to regular
 * WhatsApp accounts, so they go out as a text menu with numbered options.
 */
export function interactiveAsText(args: {
  headerText?: string;
  bodyText: string;
  footerText?: string;
  options: string[];
}): string {
  const menu = args.options
    .map((title, i) => `${NUMBER_EMOJI[i] ?? `${i + 1}.`} ${title}`)
    .join('\n');
  return [
    args.headerText && `*${args.headerText}*`,
    args.bodyText,
    menu,
    args.footerText && `_${args.footerText}_`,
  ]
    .filter(Boolean)
    .join('\n\n');
}

export async function evolutionSendInteractive(
  args: Base & {
    to: string;
    headerText?: string;
    bodyText: string;
    footerText?: string;
    options: string[];
    contextMessageId?: string;
  },
  client: EvolutionClient | null = evolutionClientFromEnv()
): Promise<EvolutionSendResult> {
  return evolutionSendText(
    {
      phoneNumberId: args.phoneNumberId,
      accessToken: args.accessToken,
      to: args.to,
      text: interactiveAsText(args),
      contextMessageId: args.contextMessageId,
    },
    client
  );
}

export class EvolutionTemplatesUnsupportedError extends Error {
  constructor() {
    super(
      'Message templates are not available on WhatsApp connected by QR code. Send a regular message instead.'
    );
    this.name = 'EvolutionTemplatesUnsupportedError';
  }
}
