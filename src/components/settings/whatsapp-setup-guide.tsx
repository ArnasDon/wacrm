'use client';

import type { ReactNode } from 'react';
import { Copy, ExternalLink } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { REQUIRED_TOKEN_SCOPES } from '@/lib/whatsapp/setup-check-types';

const SETUP_STEPS = ['step1', 'step2', 'step3', 'step4', 'step5'] as const;

function CopyField({
  label,
  value,
  onCopy,
}: {
  label: string;
  value: string;
  onCopy: (value: string) => void;
}) {
  const t = useTranslations('Settings.whatsapp');
  return (
    <div className="space-y-1">
      <p className="text-xs font-medium text-foreground">{label}</p>
      <div className="flex gap-2">
        <Input
          readOnly
          value={value}
          aria-label={label}
          className="h-8 bg-muted border-border text-muted-foreground font-mono text-xs"
        />
        <Button
          variant="outline"
          size="icon-sm"
          onClick={() => onCopy(value)}
          aria-label={`${t('copyValue')}: ${label}`}
          className="shrink-0"
        >
          <Copy className="size-3.5" />
        </Button>
      </div>
    </div>
  );
}

export function WhatsAppSetupGuide({
  webhookUrl,
  verifyToken,
  onCopy,
}: {
  webhookUrl: string;
  verifyToken: string | null;
  onCopy: (value: string) => void;
}) {
  const t = useTranslations('Settings.whatsapp');

  const extras: Partial<Record<(typeof SETUP_STEPS)[number], ReactNode>> = {
    step2: (
      <ul className="mt-1 space-y-0.5">
        {REQUIRED_TOKEN_SCOPES.map((scope) => (
          <li key={scope}>
            <code className="text-xs text-foreground">{scope}</code>
          </li>
        ))}
      </ul>
    ),
    step4: (
      <div className="mt-2 space-y-2">
        <CopyField label={t('setupGuide.callbackUrl')} value={webhookUrl} onCopy={onCopy} />
        {verifyToken ? (
          <CopyField label={t('setupGuide.verifyToken')} value={verifyToken} onCopy={onCopy} />
        ) : (
          <p className="text-xs">{t('setupGuide.verifyTokenHidden')}</p>
        )}
      </div>
    ),
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-foreground text-base">{t('setupInstructions')}</CardTitle>
        <CardDescription className="text-muted-foreground">{t('setupInstructionsDesc')}</CardDescription>
      </CardHeader>
      <CardContent>
        <ol className="space-y-4">
          {SETUP_STEPS.map((step, index) => (
            <li key={step} className="flex gap-3">
              <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">
                {index + 1}
              </span>
              <div className="min-w-0 space-y-1 text-sm text-muted-foreground">
                <p className="font-medium text-foreground">{t(`setupGuide.${step}Title`)}</p>
                <p className="leading-relaxed">{t(`setupGuide.${step}Body`)}</p>
                {extras[step]}
              </div>
            </li>
          ))}
        </ol>
        <div className="mt-4 pt-4 border-t border-border">
          <a
            href="https://developers.facebook.com/docs/whatsapp/cloud-api/get-started"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-sm text-primary hover:text-primary/80 transition-colors"
          >
            <ExternalLink className="size-3.5" />
            {t('metaDocs')}
          </a>
        </div>
      </CardContent>
    </Card>
  );
}
