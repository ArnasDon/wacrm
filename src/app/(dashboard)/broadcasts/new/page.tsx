'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import { toast } from 'sonner';
import { MessageTemplate } from '@/types';
import { Step1ChooseTemplate } from '@/components/broadcasts/step1-choose-template';
import { Step2SelectAudience } from '@/components/broadcasts/step2-select-audience';
import { Step3Personalize } from '@/components/broadcasts/step3-personalize';
import { TemplatePhonePreview } from '@/components/broadcasts/template-phone-preview';
import { Step4ScheduleSend } from '@/components/broadcasts/step4-schedule-send';
import { useBroadcastSending } from '@/hooks/use-broadcast-sending';
import { CheckIcon, CircleIcon, ArrowLeftIcon } from "@phosphor-icons/react";
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useTranslations } from 'next-intl';


export default function NewBroadcastPage() {
  const router = useRouter();
  const t = useTranslations('Broadcasts.new');
  const { accountId } = useAuth();
  const { createAndSendBroadcast, isProcessing, progress } = useBroadcastSending();

  const [template, setTemplate] = useState<MessageTemplate | null>(null);
  const [audience, setAudience] = useState<{
    type: 'all' | 'tags' | 'custom_field' | 'csv';
    tagIds?: string[];
    customField?: {
      fieldId: string;
      operator: 'is' | 'is_not' | 'contains';
      value: string;
    };
    csvContacts?: { phone: string; name?: string }[];
    excludeTagIds?: string[];
  }>({ type: 'all' });
  const [variables, setVariables] = useState<
    Record<string, { type: 'static' | 'field' | 'custom_field'; value: string }>
  >({});
  const [headerMediaUrl, setHeaderMediaUrl] = useState('');
  const [name, setName] = useState('');

  async function handleSend() {
    if (!template) return;

    try {
      const { broadcastId, interruption } = await createAndSendBroadcast({
        name,
        template,
        audience: {
          type: audience.type,
          tagIds: audience.tagIds,
          customField: audience.customField,
          csvContacts: audience.csvContacts,
          excludeTagIds: audience.excludeTagIds,
        },
        variables,
        headerMediaUrl,
      });
      if (interruption === 'lease_lost') toast.warning(t('toastSendTakenOver'));
      if (interruption === 'lease_error') toast.error(t('toastSendInterrupted'));
      router.push(`/broadcasts/${broadcastId}`);
    } catch (err) {
      // Previously swallowed with console.error — the wizard would
      // just no-op, leaving the user confused. Surface the reason.
      const message = err instanceof Error ? err.message : t('broadcastFailed');
      console.error('Broadcast failed:', err);
      toast.error(message);
    }
  }

  /**
   * Writes a draft broadcast row — no recipients, no sending. The user
   * can revisit it via the list page to finish the flow later. We
   * don't persist the in-progress audience/variable config here
   * because the current schema doesn't carry it past `audience_filter`
   * and `template_variables`; those are enough for the user to
   * recognize the draft but not to exactly round-trip into the wizard.
   * A full resume-draft UX is a future polish.
   */
  async function handleSaveDraft() {
    if (!template || !name.trim()) {
      toast.error(t('toastGiveName'));
      return;
    }
    const supabase = createClient();
    const {
      data: { session },
    } = await supabase.auth.getSession();
    const user = session?.user;
    if (!user) {
      toast.error(t('toastNotSignedIn'));
      return;
    }
    if (!accountId) {
      toast.error(t('toastNotLinked'));
      return;
    }

    const { error } = await supabase.from('broadcasts').insert({
      user_id: user.id,
      account_id: accountId,
      name: name.trim(),
      template_name: template.name,
      template_language: template.language ?? 'en_US',
      template_variables: variables,
      audience_filter: {
        type: audience.type,
        tagIds: audience.tagIds,
      },
      status: 'draft',
      total_recipients: 0,
      sent_count: 0,
      delivered_count: 0,
      read_count: 0,
      replied_count: 0,
      failed_count: 0,
    });

    if (error) {
      toast.error(t('toastFailedDraft', { error: error.message }));
      return;
    }
    toast.success(t('toastDraftSaved'));
    router.push('/broadcasts');
  }

  const sections = [
    { key: 'template', done: !!template },
    { key: 'audience', done: !!template },
    { key: 'personalize', done: !!template },
    { key: 'send', done: !!name.trim() },
  ] as const;
  const checks = [
    { label: t('checkTemplate'), ok: !!template },
    { label: t('checkAudience', { type: t(`audienceType.${audience.type}`) }), ok: true },
    { label: t('checkName'), ok: !!name.trim() },
  ];

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex items-start gap-3">
        <Button variant="outline" size="icon" onClick={() => router.push('/broadcasts')} aria-label={t('back')}>
          <ArrowLeftIcon />
        </Button>
        <div>
          <h1 className="text-[28px] leading-tight font-normal tracking-tight text-foreground">{t('title')}</h1>
          <p className="mt-1 text-[15px] text-muted-foreground">{t('subtitleOnePage')}</p>
        </div>
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div
          className="min-w-0 space-y-4"
          style={{ opacity: isProcessing ? 0.6 : 1, pointerEvents: isProcessing ? 'none' : 'auto' }}
        >
          {sections.map((sec, i) => {
            const locked = sec.key !== 'template' && sec.key !== 'audience' && !template;
            return (
              <section key={sec.key} className="rounded-xl bg-card ring-1 ring-foreground/10">
                <header className="flex items-center gap-3 border-b border-border px-5 py-3.5">
                  <span
                    className={cn(
                      'flex size-7 items-center justify-center rounded-full text-xs font-medium',
                      sec.done ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground',
                    )}
                  >
                    {sec.done ? <CheckIcon className="size-3.5" /> : i + 1}
                  </span>
                  <h2 className="text-base font-medium text-foreground">{t(`steps.${sec.key}`)}</h2>
                  <span className="ml-auto text-sm text-muted-foreground">{t(`sectionHint.${sec.key}`)}</span>
                </header>
                <div className="p-5">
                  {locked ? (
                    <p className="text-sm text-muted-foreground">{t('pickTemplateFirst')}</p>
                  ) : sec.key === 'template' ? (
                    <Step1ChooseTemplate embedded selectedTemplate={template} onSelect={setTemplate} onNext={() => {}} onBack={() => {}} />
                  ) : sec.key === 'audience' ? (
                    <Step2SelectAudience embedded audience={audience} onUpdate={setAudience} onNext={() => {}} onBack={() => {}} />
                  ) : sec.key === 'personalize' && template ? (
                    <Step3Personalize
                      embedded
                      template={template}
                      variables={variables}
                      onUpdate={setVariables}
                      headerMediaUrl={headerMediaUrl}
                      onHeaderMediaUrlChange={setHeaderMediaUrl}
                      onNext={() => {}}
                      onBack={() => {}}
                    />
                  ) : template ? (
                    <Step4ScheduleSend
                      embedded
                      name={name}
                      onNameChange={setName}
                      template={template}
                      audience={audience}
                      onSend={handleSend}
                      onSaveDraft={handleSaveDraft}
                      onBack={() => {}}
                      isProcessing={isProcessing}
                      progress={progress}
                    />
                  ) : null}
                </div>
              </section>
            );
          })}
        </div>

        <aside className="space-y-4 lg:sticky lg:top-0">
          <div className="rounded-xl bg-card p-4 ring-1 ring-foreground/10">
            <p className="mb-3 text-base font-medium">{t('readyTitle')}</p>
            <ul className="space-y-2 text-sm">
              {checks.map((c) => (
                <li key={c.label} className="flex items-center gap-2">
                  <span
                    className={cn(
                      'flex size-5 items-center justify-center rounded-full',
                      c.ok ? 'bg-status-good/15 text-status-good' : 'bg-muted text-muted-foreground',
                    )}
                  >
                    {c.ok ? <CheckIcon className="size-3" /> : <CircleIcon className="size-2" weight="fill" />}
                  </span>
                  <span className={c.ok ? 'text-foreground' : 'text-muted-foreground'}>{c.label}</span>
                </li>
              ))}
            </ul>
          </div>
          <TemplatePhonePreview template={template} variables={variables} />
        </aside>
      </div>
    </div>
  );
}
