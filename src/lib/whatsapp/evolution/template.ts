// AG LABS: message templates on Evolution accounts. WhatsApp connected by
// QR code has no Meta template approval, so a template is a saved reply:
// the body is filled with its variables and sent as a regular message
// (with the header image/video/document as media, when there is one).
// Every caller of sendTemplateMessage (inbox, contact view, automations,
// broadcasts) keeps working unchanged. See docs/aglabs/adr/0001.
import type { MessageTemplate } from '@/types';
import type { SendTimeParams } from '@/lib/whatsapp/template-send-builder';
import { evolutionClientFromEnv, type EvolutionClient } from './client';
import {
  evolutionSendMedia,
  evolutionSendText,
  type EvolutionSendResult,
} from './send';
import { LOCAL_TEMPLATE_ID_PREFIX, templateAsText } from './template-text';

export { LOCAL_TEMPLATE_ID_PREFIX, templateAsText };

export class EvolutionTemplateNotFoundError extends Error {
  constructor(name: string) {
    super(`Template "${name}" was not found in this account.`);
    this.name = 'EvolutionTemplateNotFoundError';
  }
}

export async function evolutionSendTemplate(
  args: {
    phoneNumberId: string;
    accessToken: string;
    to: string;
    templateName: string;
    params?: string[];
    template?: MessageTemplate;
    messageParams?: SendTimeParams;
    contextMessageId?: string;
  },
  client: EvolutionClient | null = evolutionClientFromEnv()
): Promise<EvolutionSendResult> {
  if (!args.template) throw new EvolutionTemplateNotFoundError(args.templateName);
  const params: SendTimeParams = {
    ...args.messageParams,
    body: args.messageParams?.body ?? args.params,
  };
  const text = templateAsText(args.template, params);
  const base = {
    phoneNumberId: args.phoneNumberId,
    accessToken: args.accessToken,
    to: args.to,
    contextMessageId: args.contextMessageId,
  };

  const kind = args.template.header_type;
  const mediaUrl = params.headerMediaUrl || args.template.header_media_url;
  if ((kind === 'image' || kind === 'video' || kind === 'document') && mediaUrl) {
    return evolutionSendMedia({ ...base, kind, link: mediaUrl, caption: text }, client);
  }
  return evolutionSendText({ ...base, text }, client);
}


export function localTemplateId(): string {
  return `${LOCAL_TEMPLATE_ID_PREFIX}${crypto.randomUUID()}`;
}

export function isLocalTemplateId(id: string | null | undefined): boolean {
  return typeof id === 'string' && id.startsWith(LOCAL_TEMPLATE_ID_PREFIX);
}
