'use client';

import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import { toast } from 'sonner';
import { MessageTemplate } from '@/types';
import { Step1ChooseTemplate } from '@/components/broadcasts/step1-choose-template';
import { Step2SelectAudience } from '@/components/broadcasts/step2-select-audience';
import { Step3Personalize } from '@/components/broadcasts/step3-personalize';
import { Step4ScheduleSend } from '@/components/broadcasts/step4-schedule-send';
import {
  AudienceChangedError,
  type AudienceConfig,
} from '@/components/broadcasts/audience';
import {
  CampaignAlreadyLaunchedError,
  CampaignUnconfirmedError,
  useBroadcastSending,
} from '@/hooks/use-broadcast-sending';
import { useRequireRole } from '@/hooks/use-require-role';
import { Check } from 'lucide-react';
import { useTranslations } from 'next-intl';

const steps = [
  { label: 'template', key: 'template' },
  { label: 'audience', key: 'audience' },
  { label: 'personalize', key: 'personalize' },
  { label: 'send', key: 'send' },
] as const;

export default function NewBroadcastPage() {
  return (
    <Suspense>
      <NewBroadcast />
    </Suspense>
  );
}

function NewBroadcast() {
  const router = useRouter();
  const allowed = useRequireRole('admin');
  const t = useTranslations('Broadcasts.new');
  const { accountId } = useAuth();
  const { createAndSendBroadcast, isProcessing } = useBroadcastSending();

  const [currentStep, setCurrentStep] = useState(0);
  const [template, setTemplate] = useState<MessageTemplate | null>(null);
  const [audience, setAudience] = useState<AudienceConfig>({ type: 'all' });
  const [variables, setVariables] = useState<
    Record<string, { type: 'static' | 'field' | 'custom_field'; value: string }>
  >({});
  const [headerMediaUrl, setHeaderMediaUrl] = useState('');
  const [name, setName] = useState('');

  // A draft opens with everything it was saved with.
  const draftId = useSearchParams().get('draft');
  useEffect(() => {
    if (!draftId || !allowed) return;
    let current = true;
    void (async () => {
      const supabase = createClient();
      const { data: draft, error } = await supabase
        .from('broadcasts')
        .select('name, template_name, template_language, template_variables, audience_filter, header_media_url')
        .eq('id', draftId)
        .eq('status', 'draft')
        .maybeSingle();
      const { data: saved, error: templateError } = draft
        ? await supabase
            .from('message_templates')
            .select('*')
            .eq('name', draft.template_name)
            .eq('language', draft.template_language)
            .maybeSingle()
        : { data: null, error: null };
      if (!current) return;
      if (error || templateError || !draft) {
        toast.error(t('draftNotLoaded'));
        return;
      }
      setName(draft.name);
      if (draft.audience_filter) setAudience(draft.audience_filter);
      setVariables(draft.template_variables ?? {});
      setHeaderMediaUrl(draft.header_media_url ?? '');
      // Without its template, the first step is choosing another one.
      if (saved) setTemplate(saved);
      setCurrentStep(saved ? 3 : 0);
    })();
    return () => {
      current = false;
    };
  }, [draftId, allowed, t]);

  async function handleSend(confirmedRecipients: number) {
    if (!template) return;

    try {
      const broadcastId = await createAndSendBroadcast({
        name,
        template,
        audience,
        variables,
        headerMediaUrl,
        confirmedRecipients,
        draftId: draftId ?? undefined,
      });
      router.push(`/broadcasts/${broadcastId}`);
    } catch (err) {
      if (err instanceof AudienceChangedError) {
        toast.error(t('toastAudienceChanged'));
        return;
      }
      if (err instanceof CampaignAlreadyLaunchedError) {
        toast.warning(t('toastAlreadyLaunched'));
        router.push(`/broadcasts/${err.broadcastId}`);
        return;
      }
      if (err instanceof CampaignUnconfirmedError) {
        toast.error(t('toastUnconfirmed'));
        return;
      }
      // The hook's own message is internal and in English: log it, and tell
      // the person what happened in their language.
      console.error('Broadcast failed:', err);
      toast.error(t('toastSendFailed'));
    }
  }

  /** Keeps the campaign as it is, with nobody in it and nothing sent. */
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

    const draft = {
      user_id: user.id,
      account_id: accountId,
      name: name.trim(),
      template_name: template.name,
      template_language: template.language ?? 'en_US',
      template_variables: variables,
      audience_filter: audience,
      header_media_url: headerMediaUrl.trim() || null,
      status: 'draft',
      total_recipients: 0,
      sent_count: 0,
      delivered_count: 0,
      read_count: 0,
      replied_count: 0,
      failed_count: 0,
    };
    const { error } = draftId
      ? await supabase.from('broadcasts').update(draft).eq('id', draftId).eq('status', 'draft')
      : await supabase.from('broadcasts').insert(draft);

    if (error) {
      console.error('Draft save failed:', error);
      toast.error(t('toastFailedDraft'));
      return;
    }
    toast.success(t('toastDraftSaved'));
    router.push('/broadcasts');
  }

  if (!allowed) return null;

  return (
    <div className="mx-auto max-w-3xl space-y-8">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold text-foreground">{t('title')}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {t('subtitle')}
        </p>
      </div>

      {/* Step Indicator */}
      <div className="flex items-center justify-between">
        {steps.map((step, index) => {
          const isActive = index === currentStep;
          const isCompleted = index < currentStep;

          return (
            <div key={step.key} className="flex flex-1 items-center">
              <div className="flex items-center gap-2">
                <div
                  className={`flex h-8 w-8 items-center justify-center rounded-full text-xs font-medium transition-all ${
                    isCompleted
                      ? 'bg-primary text-primary-foreground'
                      : isActive
                        ? 'border-2 border-primary bg-primary/10 text-primary'
                        : 'border border-border bg-muted text-muted-foreground'
                  }`}
                >
                  {isCompleted ? <Check className="h-4 w-4" /> : index + 1}
                </div>
                <span
                  className={`hidden text-sm font-medium sm:block ${
                    isActive ? 'text-foreground' : isCompleted ? 'text-primary' : 'text-muted-foreground'
                  }`}
                >
                  {t(`steps.${step.label}`)}
                </span>
              </div>
              {index < steps.length - 1 && (
                <div
                  className={`mx-3 h-px flex-1 ${
                    index < currentStep ? 'bg-primary' : 'bg-muted'
                  }`}
                />
              )}
            </div>
          );
        })}
      </div>

      {/* Step Content */}
      <div className="relative min-h-[400px]">
        <div
          className="transition-all duration-300 ease-in-out"
          style={{
            opacity: isProcessing ? 0.6 : 1,
            pointerEvents: isProcessing ? 'none' : 'auto',
          }}
        >
          {currentStep === 0 && (
            <Step1ChooseTemplate
              selectedTemplate={template}
              onSelect={setTemplate}
              onNext={() => setCurrentStep(1)}
              onBack={() => router.push('/broadcasts')}
            />
          )}
          {currentStep === 1 && (
            <Step2SelectAudience
              audience={audience}
              onUpdate={setAudience}
              onNext={() => setCurrentStep(2)}
              onBack={() => setCurrentStep(0)}
            />
          )}
          {currentStep === 2 && template && (
            <Step3Personalize
              template={template}
              variables={variables}
              onUpdate={setVariables}
              headerMediaUrl={headerMediaUrl}
              onHeaderMediaUrlChange={setHeaderMediaUrl}
              onNext={() => setCurrentStep(3)}
              onBack={() => setCurrentStep(1)}
            />
          )}
          {currentStep === 3 && template && (
            <Step4ScheduleSend
              name={name}
              onNameChange={setName}
              template={template}
              audience={audience}
              onSend={handleSend}
              onSaveDraft={handleSaveDraft}
              onBack={() => setCurrentStep(2)}
              isProcessing={isProcessing}
            />
          )}
        </div>
      </div>
    </div>
  );
}
