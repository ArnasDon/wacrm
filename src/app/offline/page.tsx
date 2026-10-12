'use client';

import { useTranslations } from 'next-intl';
import { WifiOff, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';

export default function OfflinePage() {
  const t = useTranslations('Offline');

  return (
    <div className="flex min-h-screen flex-col items-center justify-center p-6 text-center">
      <div className="flex size-20 items-center justify-center rounded-2xl bg-muted/60 text-muted-foreground ring-1 ring-border/50 shadow-sm">
        <WifiOff className="size-10" />
      </div>
      <h1 className="mt-6 text-2xl font-bold tracking-tight text-foreground">
        {t('title')}
      </h1>
      <p className="text-muted-foreground mx-auto mt-2 max-w-sm text-sm leading-relaxed">
        {t('description')}
      </p>
      <div className="mt-8 flex items-center justify-center gap-3">
        <Button
          onClick={() => window.location.reload()}
          className="gap-2"
        >
          <RotateCcw className="size-4" />
          {t('tryAgain')}
        </Button>
      </div>
    </div>
  );
}
