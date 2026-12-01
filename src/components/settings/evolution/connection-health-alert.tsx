'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { TriangleAlert } from 'lucide-react';
import { useAuth } from '@/hooks/use-auth';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { evolutionCopy } from './copy';

export function EvolutionConnectionHealthAlert() {
  const pathname = usePathname();
  const { accountId, canManageMembers } = useAuth();
  if (!accountId || !canManageMembers) return null;
  if (pathname !== '/inicio' && pathname !== '/dashboard') return null;
  return <ConnectionHealthAlert key={accountId} />;
}

function ConnectionHealthAlert() {
  const [quiet, setQuiet] = useState(false);
  const copy = evolutionCopy(process.env.NEXT_PUBLIC_APP_LOCALE);

  useEffect(() => {
    const controller = new AbortController();
    const check = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const response = await fetch('/api/evolution/health', {
          cache: 'no-store',
          signal: controller.signal,
        });
        const data = response.ok ? await response.json() : null;
        if (!controller.signal.aborted) setQuiet(data?.inboundQuiet === true);
      } catch {
        if (!controller.signal.aborted) setQuiet(false);
      }
    };

    void check();
    const timer = window.setInterval(check, 5 * 60_000);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, []);

  if (!quiet) return null;

  return (
    <Alert className="mb-4">
      <TriangleAlert className="size-4 text-amber-600 dark:text-amber-400" />
      <AlertDescription>
        <p>{copy.quiet}</p>
        <Link href="/settings?tab=whatsapp" className="font-medium underline">
          {copy.openSettings}
        </Link>
      </AlertDescription>
    </Alert>
  );
}
