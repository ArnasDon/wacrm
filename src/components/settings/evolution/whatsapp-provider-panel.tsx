'use client';

// AG LABS: WhatsApp settings with a choice of connection. QR code (Evolution
// API) or Meta's official API, which keeps the upstream <WhatsAppConfig />
// untouched. Falls back to that panel when the server has no Evolution
// configured or the caller is not an admin.
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import {
  CheckCircle2,
  Loader2,
  QrCode,
  RotateCcw,
  Smartphone,
  Unplug,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { SettingsPanelHead } from '../settings-panel-head';
import { WhatsAppConfig } from '../whatsapp-config';
import { evolutionCopy } from './copy';
import { BroadcastPacing } from './broadcast-pacing';

type Qr = { base64: string | null; code: string | null } | null;
type View =
  | { available: false }
  | { available: true; provider: 'meta' }
  | {
      available: true;
      provider: 'evolution' | null;
      state: 'none' | 'open' | 'connecting' | 'close';
      qr: Qr;
      phoneNumber: string | null;
      profileName: string | null;
    };
type EvolutionView = Extract<View, { state: string }>;

const POLL_MS = 3000;
const copy = evolutionCopy(process.env.NEXT_PUBLIC_APP_LOCALE);

async function request(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  signal?: AbortSignal
): Promise<View | null> {
  const res = await fetch('/api/evolution/connection', {
    method,
    cache: 'no-store',
    signal,
  });
  if (res.status === 401 || res.status === 403) return null;
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body?.error ?? 'request_failed');
  return body as View;
}

export function WhatsAppProviderPanel() {
  const [view, setView] = useState<View | null | undefined>(undefined);
  const [choice, setChoice] = useState<'qr' | 'meta'>('qr');

  useEffect(() => {
    request('GET')
      .then(setView)
      .catch(() => setView(null));
  }, []);

  if (view === undefined) {
    return (
      <div className="text-muted-foreground flex items-center gap-2 py-10 text-sm">
        <Loader2 className="size-4 animate-spin" />
        {copy.loading}
      </div>
    );
  }
  if (!view || !view.available || view.provider === 'meta') {
    return <WhatsAppConfig />;
  }

  const evolutionView = view as EvolutionView;
  const canChoose = evolutionView.state === 'none';

  return (
    <div className="space-y-6">
      {canChoose && (
        <div
          role="radiogroup"
          aria-label={copy.chooseLabel}
          className="bg-muted/40 inline-flex rounded-lg border p-1"
        >
          {(['qr', 'meta'] as const).map((option) => (
            <button
              key={option}
              type="button"
              role="radio"
              aria-checked={choice === option}
              onClick={() => setChoice(option)}
              className={cn(
                'rounded-md px-3 py-1.5 text-sm transition-colors',
                choice === option
                  ? 'bg-background text-foreground font-medium shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {option === 'qr' ? copy.optionQr : copy.optionMeta}
            </button>
          ))}
        </div>
      )}
      {canChoose && choice === 'meta' ? (
        <WhatsAppConfig />
      ) : (
        <EvolutionConnection initial={evolutionView} onChange={setView} />
      )}
    </div>
  );
}

function EvolutionConnection({
  initial,
  onChange,
}: {
  initial: EvolutionView;
  onChange: (view: View | null) => void;
}) {
  const [view, setView] = useState<EvolutionView>(initial);
  const [busy, setBusy] = useState(false);

  const apply = useCallback(
    (next: View | null) => {
      if (next && next.available && 'state' in next) setView(next);
      else onChange(next);
    },
    [onChange]
  );

  // Poll while pairing until the phone links.
  useEffect(() => {
    if (view.state !== 'connecting' || busy) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const next = await request('GET', controller.signal);
        if (controller.signal.aborted) return;
        apply(next);
        if (next && 'state' in next && next.state === 'open') {
          toast.success(copy.connectedToast);
        }
        if (!next || !('state' in next) || next.state !== 'connecting') return;
      } catch {
        // A temporary provider error should not stop polling for the QR code.
      }
      if (!controller.signal.aborted) timer = setTimeout(poll, POLL_MS);
    };
    timer = setTimeout(poll, POLL_MS);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [view.state, busy, apply]);

  const run = async (method: 'POST' | 'PUT' | 'PATCH' | 'DELETE') => {
    setBusy(true);
    try {
      if (method === 'DELETE') {
        await request('DELETE');
        apply(await request('GET'));
      } else {
        const next = await request(method);
        apply(next);
        if (method === 'PUT' && next && 'state' in next && next.state === 'open') {
          toast.success(copy.restarted);
        }
      }
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      toast.error(
        copy.errors[code as keyof typeof copy.errors] ?? copy.errors.default
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="animate-in fade-in-50 duration-200">
      <SettingsPanelHead title={copy.title} description={copy.description} />
      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <StatusDot state={view.state} />
              {copy.state[view.state]}
            </CardTitle>
            {view.state === 'open' && (
              <CardDescription>
                {[view.profileName, view.phoneNumber && `+${view.phoneNumber}`]
                  .filter(Boolean)
                  .join(' · ')}
              </CardDescription>
            )}
          </CardHeader>
          <CardContent className="space-y-4">
            {view.state === 'none' && (
              <Button onClick={() => run('POST')} disabled={busy}>
                {busy ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <QrCode className="size-4" />
                )}
                {copy.connect}
              </Button>
            )}

            {view.state === 'connecting' && (
              <div className="flex flex-col items-start gap-4 sm:flex-row">
                <div className="flex size-56 shrink-0 items-center justify-center rounded-lg border bg-white p-2">
                  {view.qr?.base64 ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={view.qr.base64}
                      alt={copy.qrAlt}
                      className="size-full"
                    />
                  ) : (
                    <Loader2 className="text-muted-foreground size-6 animate-spin" />
                  )}
                </div>
                <ol className="text-muted-foreground list-decimal space-y-1.5 pl-5 text-sm">
                  {copy.steps.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ol>
              </div>
            )}

            {(view.state === 'open' || view.state === 'close') && (
              <div className="flex flex-wrap gap-2">
                <Dialog>
                  <DialogTrigger
                    render={<Button variant="outline" disabled={busy} />}
                  >
                    <RotateCcw className="size-4" />
                    {copy.reconnect}
                  </DialogTrigger>
                  <DialogContent>
                    <DialogHeader>
                      <DialogTitle>{copy.reconnect}</DialogTitle>
                      <DialogDescription>
                        {view.state === 'open' ? copy.reconnectHint : copy.newQrHint}
                      </DialogDescription>
                    </DialogHeader>
                    <DialogFooter>
                      <DialogClose render={<Button variant="outline" />}>
                        {copy.keepConnection}
                      </DialogClose>
                      <DialogClose
                        render={
                          <Button
                            variant={view.state === 'open' ? 'outline' : 'default'}
                            onClick={() => run('PATCH')}
                          />
                        }
                      >
                        {copy.newQr}
                      </DialogClose>
                      {view.state === 'open' && (
                        <DialogClose render={<Button onClick={() => run('PUT')} />}>
                          {copy.reconnect}
                        </DialogClose>
                      )}
                    </DialogFooter>
                  </DialogContent>
                </Dialog>
                {view.state === 'open' && (
                  <Button
                    variant="ghost"
                    onClick={() => run('DELETE')}
                    disabled={busy}
                  >
                    <Unplug className="size-4" />
                    {copy.disconnect}
                  </Button>
                )}
              </div>
            )}

            {(view.state === 'close' || view.state === 'connecting') && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => run('DELETE')}
                disabled={busy}
              >
                {copy.cancel}
              </Button>
            )}
          </CardContent>
        </Card>

        <div className="space-y-4">
          <div className="text-muted-foreground space-y-2 rounded-xl border px-4 py-3 text-sm">
            <p className="flex gap-2">
              <Smartphone className="mt-0.5 size-4 shrink-0" />
              {copy.notice}
            </p>
            {view.state === 'open' && (
              <p className="flex gap-2">
                <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
                {copy.openHint}
              </p>
            )}
          </div>
          {view.state === 'open' && <BroadcastPacing />}
        </div>
      </div>
    </section>
  );
}

function StatusDot({ state }: { state: EvolutionView['state'] }) {
  return (
    <span
      aria-hidden
      className={cn(
        'inline-block size-2 rounded-full',
        state === 'open' && 'bg-emerald-500',
        state === 'connecting' && 'animate-pulse bg-amber-500',
        (state === 'none' || state === 'close') && 'bg-muted-foreground/40'
      )}
    />
  );
}
