'use client';

import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';

/** The audience could not be read: say so instead of showing a number. */
export function AudienceCountError({ onRetry }: { onRetry: () => void }) {
  const t = useTranslations('Broadcasts.wizard.audienceCount');
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2 text-xs text-destructive">
      {t('error')}
      <Button variant="outline" size="sm" onClick={onRetry}>
        {t('retry')}
      </Button>
    </div>
  );
}
