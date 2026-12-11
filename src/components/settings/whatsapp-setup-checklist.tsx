'use client';

import { AlertTriangle, CheckCircle2, CircleDashed, Loader2, XCircle } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  canOfferSubscribe,
  setupCheckDisplayParams,
  type SetupCheck,
  type SetupCheckStatus,
} from '@/lib/whatsapp/setup-check-types';

const STATUS_ICON: Record<SetupCheckStatus, typeof CheckCircle2> = {
  pass: CheckCircle2,
  warn: AlertTriangle,
  fail: XCircle,
  skipped: CircleDashed,
};

const STATUS_TONE: Record<SetupCheckStatus, string> = {
  pass: 'text-primary',
  warn: 'text-amber-500',
  fail: 'text-destructive',
  skipped: 'text-muted-foreground',
};

function formatDate(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
}

export function WhatsAppSetupChecklist({
  checks,
  canEdit,
  subscribing,
  onSubscribe,
}: {
  checks: readonly SetupCheck[];
  canEdit: boolean;
  subscribing: boolean;
  onSubscribe: () => void;
}) {
  const t = useTranslations('Settings.whatsapp.setupChecks');

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-foreground">{t('title')}</CardTitle>
        <CardDescription className="text-muted-foreground">{t('description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <ul className="space-y-3">
          {checks.map((check) => {
            const Icon = STATUS_ICON[check.status];
            return (
              <li key={check.id} className="flex items-start gap-3">
                <Icon
                  className={`size-4 mt-0.5 shrink-0 ${STATUS_TONE[check.status]}`}
                  aria-label={t(`status.${check.status}`)}
                />
                <div className="min-w-0 space-y-0.5">
                  <p className="text-sm font-medium text-foreground">{t(`labels.${check.id}`)}</p>
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    {t(`messages.${check.code}`, setupCheckDisplayParams(check, formatDate))}
                  </p>
                  {check.detail && (
                    <p className="text-xs text-muted-foreground leading-relaxed break-words">
                      {check.detail}
                    </p>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
        {canEdit && canOfferSubscribe(checks) && (
          <Button variant="outline" size="sm" onClick={onSubscribe} disabled={subscribing}>
            {subscribing ? <Loader2 className="size-3.5 animate-spin" /> : null}
            {subscribing ? t('subscribing') : t('subscribeApp')}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
