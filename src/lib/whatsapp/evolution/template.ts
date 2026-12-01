// AG LABS: message templates on Evolution accounts. WhatsApp connected by
// QR code has no Meta template approval, so a template is a saved reply:
// the body is filled with its variables and sent as a regular message
// (with the header image/video/document as media, when there is one).
// Every caller of sendTemplateMessage (inbox, contact view, automations,
// broadcasts) keeps working unchanged. See docs/aglabs/adr/0001.
import type { MessageTemplate } from '@/types';
import { renderTemplateBody } from '@/lib/whatsapp/template-body';
import type { SendTimeParams } from '@/lib/whatsapp/template-send-builder';
import { evolutionClientFromEnv, type EvolutionClient } from './client';
import {
  evolutionSendMedia,
  evolutionSendText,
  interactiveAsText,
  type EvolutionSendResult,
} from './send';

export class EvolutionTemplateNotFoundError extends Error {
  constructor(name: string) {
    super(`Template "${name}" was not found in this account.`);
    this.name = 'EvolutionTemplateNotFoundError';
  }
}

function fillFirstVar(text: string, value?: string): string {
  return value ? text.replace(/\{\{[A-Za-z0-9_]+\}\}/, value) : text;
}

/** The message a template becomes on WhatsApp connected by QR code. */
export function templateAsText(
  template: Pick<
    MessageTemplate,
    'header_type' | 'header_content' | 'body_text' | 'footer_text' | 'buttons'
  >,
  params: SendTimeParams = {}
): string {
  const header =
    template.header_type === 'text' && template.header_content
      ? fillFirstVar(template.header_content, params.headerText)
      : undefined;
  const body = renderTemplateBody(template.body_text ?? '', params.body ?? []);

  const quickReplies: string[] = [];
  const links: string[] = [];
  (template.buttons ?? []).forEach((b, i) => {
    const override = params.buttonParams?.[i];
    switch (b.type) {
      case 'QUICK_REPLY':
        quickReplies.push(b.text);
        break;
      case 'URL':
        links.push(`${b.text}: ${fillFirstVar(b.url, override ?? b.example)}`);
        break;
      case 'PHONE_NUMBER':
        links.push(`${b.text}: ${b.phone_number}`);
        break;
      case 'COPY_CODE':
        links.push(`${b.text}: ${override ?? b.example}`);
        break;
    }
  });

  const bodyWithLinks = [body, ...links].filter(Boolean).join('\n\n');
  if (quickReplies.length > 0) {
    return interactiveAsText({
      headerText: header,
      bodyText: bodyWithLinks,
      footerText: template.footer_text || undefined,
      options: quickReplies,
    });
  }
  return [
    header && `*${header}*`,
    bodyWithLinks,
    template.footer_text && `_${template.footer_text}_`,
  ]
    .filter(Boolean)
    .join('\n\n');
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

/**
 * Templates saved on an Evolution account never go to Meta: they are
 * approved on save and carry a local id in `meta_template_id`, so edit
 * and delete skip the Meta calls.
 */
export const LOCAL_TEMPLATE_ID_PREFIX = 'evo-';

export function localTemplateId(): string {
  return `${LOCAL_TEMPLATE_ID_PREFIX}${crypto.randomUUID()}`;
}

export function isLocalTemplateId(id: string | null | undefined): boolean {
  return typeof id === 'string' && id.startsWith(LOCAL_TEMPLATE_ID_PREFIX);
}
