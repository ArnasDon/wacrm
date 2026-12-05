'use client';

// Error boundary for every page under the root layout. Without it a
// thrown render error shows Next's bare default page. The message stays
// generic (server error details never reach the browser in production);
// the digest lets support find the matching entry in the Vercel logs.

import { useEffect } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { AlertTriangle } from 'lucide-react';
import { Button, buttonVariants } from '@/components/ui/button';

export default function Error({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  const t = useTranslations('ErrorPages');

  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main className="flex min-h-[60vh] flex-col items-center justify-center gap-4 p-6 text-center">
      <AlertTriangle className="h-10 w-10 text-destructive" aria-hidden />
      <h1 className="text-xl font-semibold">{t('errorTitle')}</h1>
      <p className="max-w-md text-sm text-muted-foreground">{t('errorDesc')}</p>
      {error.digest ? (
        <p className="text-xs text-muted-foreground">{t('reference', { digest: error.digest })}</p>
      ) : null}
      <div className="flex gap-2">
        <Button onClick={() => retry()}>{t('retry')}</Button>
        <Link href="/dashboard" className={buttonVariants({ variant: 'outline' })}>
          {t('home')}
        </Link>
      </div>
    </main>
  );
}
