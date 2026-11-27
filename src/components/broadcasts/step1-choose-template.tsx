'use client';

import { useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { MessageTemplate } from '@/types';
import { Button } from '@/components/ui/button';
import { CircleNotchIcon as Loader2, FileTextIcon as FileText, ArrowRightIcon as ArrowRight, ChatTextIcon, ImageIcon, VideoIcon, CheckIcon, PencilSimpleIcon, CursorClickIcon } from "@phosphor-icons/react";
import { useLocale, useTranslations } from 'next-intl';
import { Chip, IconTile, type Tone } from '@/components/ef';
import { cn } from '@/lib/utils';
import { humanizeTemplateName, splitTemplateBody, templateLanguageLabel } from '@/lib/templates/display';

interface Step1Props {
  /** One-page composer: hide this step's own title and Back/Next footer. */
  embedded?: boolean;
  selectedTemplate: MessageTemplate | null;
  onSelect: (template: MessageTemplate) => void;
  onNext: () => void;
  onBack: () => void;
}

export function Step1ChooseTemplate({ embedded, selectedTemplate, onSelect, onNext, onBack }: Step1Props) {
  const t = useTranslations('Broadcasts.wizard');
  const [templates, setTemplates] = useState<MessageTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    async function fetchTemplates() {
      try {
        const supabase = createClient();
        // Only APPROVED templates can be sent via Meta — anything else
        // would 400 at broadcast time. Hide them rather than letting
        // the user pick a template that will fail.
        const { data, error: fetchError } = await supabase
          .from('message_templates')
          .select('*')
          .eq('status', 'APPROVED')
          .order('created_at', { ascending: false });

        if (fetchError) throw fetchError;
        setTemplates(data ?? []);
      } catch (err) {
        setError(err instanceof Error ? err.message : t('chooseTemplate.errorLoad'));
      } finally {
        setLoading(false);
      }
    }

    fetchTemplates();
  }, []);

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex h-64 flex-col items-center justify-center gap-2">
        <p className="text-sm text-destructive">{error}</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        {!embedded && <h2 className="text-base font-semibold text-foreground">{t('chooseTemplate.title')}</h2>}
        <p className="mt-1 text-sm text-muted-foreground">
          {t('chooseTemplate.subtitle')}
        </p>
      </div>

      {templates.length === 0 ? (
        <div className="flex h-48 flex-col items-center justify-center rounded-xl border border-border bg-card/50">
          <FileText className="mb-2 h-8 w-8 text-muted-foreground" />
          <p className="text-sm text-muted-foreground">{t('chooseTemplate.noTemplates')}</p>
          <p className="mt-1 text-xs text-muted-foreground">{t('chooseTemplate.createFirst')}</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
          {templates.map((template) => (
            <TemplateCard
              key={template.id}
              template={template}
              selected={selectedTemplate?.id === template.id}
              onSelect={() => onSelect(template)}
            />
          ))}
        </div>
      )}

      {!embedded && (
      <div className="flex items-center justify-between border-t border-border pt-4">
        <Button variant="outline" onClick={onBack} className="border-border text-muted-foreground">
          {t('back')}
        </Button>
        <Button
          onClick={onNext}
          disabled={!selectedTemplate}
          className="bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
        >
          {t('next')}
          <ArrowRight className="h-4 w-4" />
        </Button>
      </div>
      )}
    </div>
  );
}

const HEADER_ICON = { text: ChatTextIcon, image: ImageIcon, video: VideoIcon, document: FileText } as const;
const CATEGORY_TONE: Record<MessageTemplate['category'], Tone> = { Marketing: 'orange', Utility: 'blue', Authentication: 'neutral' };

/**
 * A template as a person sees it: a readable name, the language in words,
 * the message as a WhatsApp bubble with its blanks marked, and what it
 * carries (image, buttons, footer). Selected = ink ring + check.
 */
function TemplateCard({ template, selected, onSelect }: { template: MessageTemplate; selected: boolean; onSelect: () => void }) {
  const t = useTranslations('Broadcasts.wizard.chooseTemplate');
  const locale = useLocale();
  const Head = HEADER_ICON[template.header_type ?? 'text'] ?? ChatTextIcon;
  const blanks = splitTemplateBody(template.body_text).filter((p) => p.kind === 'blank').length;
  const buttons = template.buttons?.length ?? 0;
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={cn(
        'relative flex flex-col gap-3 rounded-lg bg-card p-3 text-left ring-1 transition-shadow',
        selected ? 'ring-2 ring-foreground' : 'ring-line hover:shadow-md',
      )}
    >
      <div className="flex items-start gap-3 pr-7">
        <IconTile icon={Head} size="sm" />
        <div className="min-w-0">
          <p className="truncate text-[15px] font-medium text-foreground" title={template.name}>
            {humanizeTemplateName(template.name)}
          </p>
          <p className="mt-0.5 flex items-center gap-2 text-sm text-muted-foreground">
            <Chip tone={CATEGORY_TONE[template.category] ?? 'neutral'}>{t(`category.${template.category}`)}</Chip>
            {templateLanguageLabel(template.language ?? 'en_US', locale)}
          </p>
        </div>
      </div>
      {selected && (
        <span className="absolute top-3 right-3 flex size-5 items-center justify-center rounded-full bg-foreground text-background">
          <CheckIcon className="size-3" />
        </span>
      )}

      {/* The message as it lands in WhatsApp */}
      <div className="rounded-md bg-[#efeae2] p-2.5 dark:bg-muted">
        <div className="rounded-md rounded-tl-none bg-card px-3 py-2 text-sm leading-relaxed text-foreground shadow-sm">
          <p className="line-clamp-3">
            {splitTemplateBody(template.body_text).map((part, i) =>
              part.kind === 'text' ? (
                <span key={i}>{part.text}</span>
              ) : (
                <span key={i} className="mx-0.5 rounded bg-accent-blue-soft px-1 py-px text-xs font-medium text-accent-blue">
                  {t('blank', { n: part.key })}
                </span>
              ),
            )}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        {template.header_type && template.header_type !== 'text' && (
          <span className="inline-flex items-center gap-1"><Head className="size-3.5" />{t(`header.${template.header_type}`)}</span>
        )}
        {blanks > 0 && <span className="inline-flex items-center gap-1"><PencilSimpleIcon className="size-3.5" />{t('blanks', { count: blanks })}</span>}
        {buttons > 0 && <span className="inline-flex items-center gap-1"><CursorClickIcon className="size-3.5" />{t('buttons', { count: buttons })}</span>}
        {blanks === 0 && buttons === 0 && (!template.header_type || template.header_type === 'text') && (
          <span className="inline-flex items-center gap-1"><ChatTextIcon className="size-3.5" />{t('plainText')}</span>
        )}
      </div>
    </button>
  );
}
