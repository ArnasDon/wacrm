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
import { CheckIcon, CircleIcon, ArrowLeftIcon, ArrowRightIcon } from "@phosphor-icons/react";
import { PageHeader, Panel } from '@/components/ef';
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
  const [step, setStep] = useState(0);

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

  const steps = [
    { key: 'template', done: !!template },
    { key: 'audience', done: !!template && step > 1 },
    { key: 'personalize', done: !!template && step > 2 },
    { key: 'send', done: false },
  ] as const;
  const checks = [
    { label: t('checkTemplate'), ok: !!template },
    { label: t('checkAudience', { type: t(`audienceType.${audience.type}`) }), ok: true },
    { label: t('checkName'), ok: !!name.trim() },
  ];
  const canNext = step === 0 ? !!template : true;
  const cur = steps[step];

  return (
    <div className="mx-auto max-w-[1400px] space-y-6">
      <PageHeader
        back={
          <Button variant="outline" size="icon" onClick={() => router.push('/broadcasts')} aria-label={t('back')}>
            <ArrowLeftIcon />
          </Button>
        }
        title={t('title')}
        context={t('subtitleOnePage')}
        actions={
          <Button variant="outline" onClick={handleSaveDraft} disabled={!template || !name.trim() || isProcessing}>
            {t('saveDraftTop')}
          </Button>
        }
      />

      {/* Step composer: rail | one step | preview */}
      <div className="grid items-start gap-6 lg:grid-cols-[240px_minmax(0,1fr)] 2xl:grid-cols-[240px_minmax(0,1fr)_360px]">
        <nav aria-label={t('stepsLabel')} className="lg:sticky lg:top-0">
          <ol className="space-y-1">
            {steps.map((st, i) => {
              const locked = i > 0 && !template;
              const on = i === step;
              return (
                <li key={st.key}>
                  <button
                    type="button"
                    disabled={locked}
                    onClick={() => setStep(i)}
                    aria-current={on ? 'step' : undefined}
                    className={cn(
                      'flex w-full items-start gap-3 rounded-md px-3 py-2.5 text-left transition-colors disabled:opacity-50',
                      on ? 'bg-card ring-1 ring-line shadow-sm' : 'hover:bg-card/60',
                    )}
                  >
                    <span
                      className={cn(
                        'mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-medium',
                        st.done ? 'bg-status-good text-white' : on ? 'bg-foreground text-background' : 'bg-card ring-1 ring-line text-muted-foreground',
                      )}
                    >
                      {st.done ? <CheckIcon className="size-3.5" /> : i + 1}
                    </span>
                    <span className="min-w-0">
                      <span className="block text-[15px] font-medium">{t(`steps.${st.key}`)}</span>
                      <span className="block text-sm text-muted-foreground">{t(`sectionHint.${st.key}`)}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>

        <div style={{ opacity: isProcessing ? 0.6 : 1, pointerEvents: isProcessing ? 'none' : 'auto' }} className="min-w-0">
          <Panel
            title={
              <span className="flex items-center gap-2">
                <span className="text-muted-foreground tabular-nums">{t('stepOf', { n: step + 1, total: steps.length })}</span>
                {t(`steps.${cur.key}`)}
              </span>
            }
          >
            {cur.key === 'template' ? (
              <Step1ChooseTemplate embedded selectedTemplate={template} onSelect={setTemplate} onNext={() => {}} onBack={() => {}} />
            ) : cur.key === 'audience' ? (
              <Step2SelectAudience embedded audience={audience} onUpdate={setAudience} onNext={() => {}} onBack={() => {}} />
            ) : cur.key === 'personalize' && template ? (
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
            {step < steps.length - 1 && (
              <div className="mt-6 flex items-center justify-between border-t border-line pt-4">
                <Button variant="outline" onClick={() => (step === 0 ? router.push('/broadcasts') : setStep(step - 1))}>
                  {step === 0 ? t('cancel') : t('prev')}
                </Button>
                <Button onClick={() => setStep(step + 1)} disabled={!canNext}>
                  {t('continueTo', { step: t(`steps.${steps[step + 1].key}`) })}
                  <ArrowRightIcon />
                </Button>
              </div>
            )}
          </Panel>
        </div>

        <aside className="hidden space-y-6 2xl:sticky 2xl:top-0 2xl:block">
          <Panel title={t('readyTitle')}>
            <ul className="space-y-2.5 text-[15px]">
              {checks.map((c) => (
                <li key={c.label} className="flex items-center gap-2.5">
                  <span className={cn('flex size-5 items-center justify-center rounded-full', c.ok ? 'bg-status-good/12 text-status-good' : 'bg-inset text-muted-foreground ring-1 ring-line')}>
                    {c.ok ? <CheckIcon className="size-3" /> : <CircleIcon className="size-2" weight="fill" />}
                  </span>
                  <span className={c.ok ? 'text-foreground' : 'text-muted-foreground'}>{c.label}</span>
                </li>
              ))}
            </ul>
          </Panel>
          <TemplatePhonePreview template={template} variables={variables} />
        </aside>
      </div>
    </div>
  );
}
