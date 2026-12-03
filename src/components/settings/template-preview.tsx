'use client';

// AG LABS: live preview of a message template, drawn like the WhatsApp
// chat the customer sees. On WhatsApp connected by QR code the template
// is sent as plain text, so the preview uses the same templateAsText the
// sender uses; on the official API it shows Meta's header, body, footer
// and buttons.
import { Fragment, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { Copy, ExternalLink, FileText, Image as ImageIcon, Phone, Reply, Video } from 'lucide-react';
import type { TemplateButton } from '@/types';
import { renderTemplateBody } from '@/lib/whatsapp/template-body';
import { templateAsText } from '@/lib/whatsapp/evolution/template-text';

type HeaderFormat = 'none' | 'text' | 'image' | 'video' | 'document';

export interface TemplatePreviewProps {
  hideTitle?: boolean;
  isEvolution: boolean;
  headerFormat: HeaderFormat;
  headerContent: string;
  headerSample: string;
  headerMediaUrl: string;
  bodyText: string;
  bodySamples: string[];
  footerText: string;
  buttons: TemplateButton[];
}

const TOKEN = /(\{\{\w+\}\}|\*[^*\n]+\*|_[^_\n]+_|~[^~\n]+~)/g;

/** WhatsApp formatting (*bold*, _italic_, ~strike~) and visible {{1}}. */
export function WhatsAppText({ text }: { text: string }) {
  const lines = text.split('\n');
  return (
    <>
      {lines.map((line, i) => (
        <Fragment key={i}>
          {i > 0 && <br />}
          {line.split(TOKEN).map((part, j) => {
            if (!part) return null;
            if (/^\{\{\w+\}\}$/.test(part)) {
              return (
                <span key={j} className="rounded bg-primary/15 px-1 font-mono text-[11px] text-primary">
                  {part}
                </span>
              );
            }
            const inner = part.slice(1, -1);
            if (part.length > 2 && part.startsWith('*') && part.endsWith('*')) return <strong key={j}>{inner}</strong>;
            if (part.length > 2 && part.startsWith('_') && part.endsWith('_')) return <em key={j}>{inner}</em>;
            if (part.length > 2 && part.startsWith('~') && part.endsWith('~')) return <s key={j}>{inner}</s>;
            return <Fragment key={j}>{part}</Fragment>;
          })}
        </Fragment>
      ))}
    </>
  );
}

function MediaPlaceholder({ format, url }: { format: HeaderFormat; url: string }) {
  const t = useTranslations('Settings.templates');
  if (format === 'image' && /^https?:\/\//.test(url)) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={url} alt="" className="mb-1.5 max-h-36 w-full rounded-md object-cover" />;
  }
  const Icon = format === 'video' ? Video : format === 'document' ? FileText : ImageIcon;
  return (
    <div className="mb-1.5 flex h-20 items-center justify-center gap-1.5 rounded-md bg-black/5 text-[11px] text-muted-foreground dark:bg-white/5">
      <Icon className="size-4" />
      {t(`previewMedia.${format === 'video' ? 'video' : format === 'document' ? 'document' : 'image'}`)}
    </div>
  );
}

function buttonIcon(type: TemplateButton['type']): ReactNode {
  switch (type) {
    case 'URL':
      return <ExternalLink className="size-3.5" />;
    case 'PHONE_NUMBER':
      return <Phone className="size-3.5" />;
    case 'COPY_CODE':
      return <Copy className="size-3.5" />;
    default:
      return <Reply className="size-3.5" />;
  }
}

export function TemplatePreview(props: TemplatePreviewProps) {
  const t = useTranslations('Settings.templates');
  // An empty sample keeps its {{n}} visible instead of blanking the text.
  const samples = props.bodySamples.map((v, i) => v.trim() || `{{${i + 1}}}`);
  const hasMedia = ['image', 'video', 'document'].includes(props.headerFormat);
  const empty = !props.bodyText.trim();

  let content: ReactNode;
  let chips: TemplateButton[] = [];
  if (props.isEvolution) {
    const text = templateAsText(
      {
        header_type: props.headerFormat === 'none' ? undefined : props.headerFormat,
        header_content: props.headerContent,
        body_text: props.bodyText,
        footer_text: props.footerText,
        buttons: props.buttons.filter((b) => b.text.trim()),
      },
      { body: samples, headerText: props.headerSample.trim() || undefined },
    );
    content = <WhatsAppText text={text} />;
  } else {
    const header =
      props.headerFormat === 'text' && props.headerContent.trim()
        ? props.headerContent.replace(/\{\{1\}\}/, props.headerSample.trim() || '{{1}}')
        : '';
    content = (
      <>
        {header && <p className="mb-1 font-semibold"><WhatsAppText text={header} /></p>}
        <WhatsAppText text={renderTemplateBody(props.bodyText, samples)} />
        {props.footerText.trim() && (
          <p className="mt-1.5 text-[11px] text-muted-foreground">{props.footerText}</p>
        )}
      </>
    );
    chips = props.buttons.filter((b) => b.text.trim());
  }

  return (
    <div className="space-y-2">
      {!props.hideTitle && (
        <p className="text-sm font-medium text-foreground">{t('previewTitle')}</p>
      )}
      <div className="rounded-xl bg-[#efeae2] p-3 dark:bg-[#0b141a]">
        {empty ? (
          <p className="py-6 text-center text-xs text-[#667781] dark:text-[#8696a0]">{t('previewEmpty')}</p>
        ) : (
          <div className="ml-auto max-w-[92%]">
            <div className="rounded-lg rounded-tr-none bg-[#d9fdd3] px-2.5 py-1.5 text-[13px] leading-snug break-words text-[#111b21] shadow-sm dark:bg-[#005c4b] dark:text-[#e9edef]">
              {hasMedia && <MediaPlaceholder format={props.headerFormat} url={props.headerMediaUrl} />}
              {content}
            </div>
            {chips.map((b, i) => (
              <div
                key={i}
                className="mt-0.5 flex items-center justify-center gap-1.5 rounded-lg bg-[#d9fdd3] px-2 py-1.5 text-[12px] font-medium text-[#027eb5] shadow-sm dark:bg-[#005c4b] dark:text-[#53bdeb]"
              >
                {buttonIcon(b.type)}
                {b.text}
              </div>
            ))}
          </div>
        )}
      </div>
      {props.isEvolution && !empty && (
        <p className="text-[11px] text-muted-foreground">{t('previewEvolutionNote')}</p>
      )}
    </div>
  );
}
