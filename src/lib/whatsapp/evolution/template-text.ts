// AG LABS: the text a template or a button menu becomes on WhatsApp
// connected by QR code. Pure (no Evolution client), so the template
// editor's preview shows exactly what template.ts sends.
import type { MessageTemplate } from '@/types';
import { renderTemplateBody } from '@/lib/whatsapp/template-body';
import type { SendTimeParams } from '@/lib/whatsapp/template-send-builder';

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

/**
 * Templates saved on an Evolution account never go to Meta: they are
 * approved on save and carry a local id in `meta_template_id`, so edit
 * and delete skip the Meta calls.
 */
export const LOCAL_TEMPLATE_ID_PREFIX = 'evo-';

/** True when the template exists on Meta (not only in this CRM). */
export function isOnMeta(template: { meta_template_id?: string | null }): boolean {
  return !!template.meta_template_id && !template.meta_template_id.startsWith(LOCAL_TEMPLATE_ID_PREFIX);
}
