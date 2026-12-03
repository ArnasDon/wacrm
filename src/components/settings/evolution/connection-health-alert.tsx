'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { RotateCcw, TriangleAlert } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/hooks/use-auth';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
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
  const [busy, setBusy] = useState(false);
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

  // Reopens the session without a QR code (PUT). The alert hides until the
  // next check; it comes back if nothing arrives.
  const restart = async () => {
    setBusy(true);
    try {
      const res = await fetch('/api/evolution/connection', {
        method: 'PUT',
        cache: 'no-store',
      });
      const view = res.ok ? await res.json().catch(() => null) : null;
      if (view?.state !== 'open') throw new Error('restart_failed');
      toast.success(copy.restarted);
      setQuiet(false);
    } catch {
      toast.error(copy.restartFailed);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Alert className="mb-4">
      <TriangleAlert className="size-4 text-amber-700 dark:text-amber-400" />
      <AlertDescription className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <p>{copy.quiet}</p>
        <Button size="sm" variant="outline" onClick={restart} disabled={busy}>
          <RotateCcw className={busy ? 'size-3.5 animate-spin' : 'size-3.5'} />
          {copy.reconnect}
        </Button>
        <Link href="/settings?tab=whatsapp" className="text-sm underline">
          {copy.openSettings}
        </Link>
      </AlertDescription>
    </Alert>
  );
}
