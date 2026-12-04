'use client';

import { useEffect, useRef, useState } from 'react';
import Script from 'next/script';
import { useTranslations } from 'next-intl';
import { Loader2, Link2, AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from '@/components/ui/card';
import {
  buildSignupRequest,
  parseSignupMessage,
  type SignupSessionInfo,
} from '@/lib/whatsapp/embedded-signup-client';

// Inlined at build time. The button only renders when both are set.
const APP_ID = process.env.NEXT_PUBLIC_META_APP_ID ?? '';
const CONFIG_ID = process.env.NEXT_PUBLIC_META_ES_CONFIG_ID ?? '';
// Version the JS SDK is initialised with. Embedded Signup makes no Graph
// calls through the SDK, so this only has to be a supported version.
const SDK_GRAPH_VERSION = process.env.NEXT_PUBLIC_META_GRAPH_VERSION || 'v21.0';

export const embeddedSignupEnabled = Boolean(APP_ID && CONFIG_ID);

// How long to wait for the session-info message after the code arrives
// (or vice versa) before giving up. Well inside the code's 5-minute TTL.
const PAIR_TIMEOUT_MS = 20_000;

type FbLoginResponse = {
  authResponse?: { code?: string } | null;
  status?: string;
};
type FacebookSdk = {
  init: (opts: Record<string, unknown>) => void;
  login: (
    cb: (res: FbLoginResponse) => void,
    opts: Record<string, unknown>
  ) => void;
};

function getFB(): FacebookSdk | undefined {
  return (window as unknown as { FB?: FacebookSdk }).FB;
}

type Phase = 'idle' | 'popup' | 'finishing';
type Notice = { tone: 'muted' | 'error'; text: string; detail?: string } | null;

export interface EmbeddedSignupResult {
  ok: boolean;
  data: Record<string, unknown>;
}

interface Props {
  /** Called with the server's answer, in the same shape as POST /api/whatsapp/config. */
  onResult: (result: EmbeddedSignupResult) => void | Promise<void>;
  disabled?: boolean;
  /** Label the button "connect a different number" when one is already saved. */
  hasConfig?: boolean;
}

export function WhatsAppEmbeddedSignup({
  onResult,
  disabled,
  hasConfig,
}: Props) {
  const t = useTranslations('Settings.whatsapp');
  const [sdkReady, setSdkReady] = useState(false);
  const [sdkFailed, setSdkFailed] = useState(false);
  const [phase, setPhase] = useState<Phase>('idle');
  const [notice, setNotice] = useState<Notice>(null);

  // One signup attempt's pieces. Refs, because the message listener and
  // the FB.login callback fire outside React's render cycle.
  const codeRef = useRef<string | null>(null);
  const infoRef = useRef<SignupSessionInfo | null>(null);
  const attemptRef = useRef(0);
  const postedRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Latest onResult, read from the long-lived message listener.
  const onResultRef = useRef(onResult);
  useEffect(() => {
    onResultRef.current = onResult;
  }, [onResult]);

  function clearTimer() {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
  }

  async function submitIfComplete() {
    const code = codeRef.current;
    const info = infoRef.current;
    if (!code || !info || postedRef.current) return;
    postedRef.current = true;
    clearTimer();
    setPhase('finishing');
    setNotice(null);
    try {
      const res = await fetch('/api/whatsapp/embedded-signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildSignupRequest(code, info)),
      });
      const data = (await res.json().catch(() => ({}))) as Record<
        string,
        unknown
      >;
      await onResultRef.current({ ok: res.ok, data });
    } catch (err) {
      console.error('[embedded-signup] request failed:', err);
      await onResultRef.current({
        ok: false,
        data: { error: t('saveFailed') },
      });
    } finally {
      setPhase('idle');
    }
  }

  // Arm a timeout once one half of the answer has arrived.
  function armTimeout() {
    if (timerRef.current || postedRef.current) return;
    const attempt = attemptRef.current;
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      if (attempt !== attemptRef.current || postedRef.current) return;
      setPhase('idle');
      setNotice({ tone: 'error', text: t('embeddedNoDetails') });
    }, PAIR_TIMEOUT_MS);
  }

  useEffect(() => {
    function onMessage(event: MessageEvent) {
      const msg = parseSignupMessage(event.origin, event.data);
      if (!msg) return;
      if (msg.kind === 'finish') {
        infoRef.current = msg.info;
        armTimeout();
        void submitIfComplete();
      } else if (msg.kind === 'cancel') {
        clearTimer();
        setPhase('idle');
        setNotice({
          tone: 'muted',
          text: msg.step
            ? t('embeddedCancelledAt', { step: msg.step })
            : t('embeddedCancelled'),
        });
      } else {
        clearTimer();
        setPhase('idle');
        setNotice({
          tone: 'error',
          text: t('embeddedFlowError', {
            message: msg.message ?? msg.code ?? '—',
          }),
          detail: msg.sessionId
            ? t('embeddedSessionId', { sessionId: msg.sessionId })
            : undefined,
        });
      }
    }
    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
      clearTimer();
    };
    // The handlers read refs only; re-binding on every render isn't needed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function initSdk() {
    const FB = getFB();
    if (!FB) {
      setSdkFailed(true);
      return;
    }
    FB.init({
      appId: APP_ID,
      autoLogAppEvents: true,
      xfbml: false,
      version: SDK_GRAPH_VERSION,
    });
    setSdkReady(true);
  }

  function launch() {
    const FB = getFB();
    if (!FB) return;
    attemptRef.current += 1;
    codeRef.current = null;
    infoRef.current = null;
    postedRef.current = false;
    clearTimer();
    setNotice(null);
    setPhase('popup');
    FB.login(
      (response) => {
        const code = response?.authResponse?.code;
        if (code) {
          codeRef.current = code;
          armTimeout();
          void submitIfComplete();
          return;
        }
        // No code: the window was closed before Finish. A CANCEL message
        // usually explains where; don't overwrite a more specific notice.
        setPhase((p) => (p === 'popup' ? 'idle' : p));
        setNotice((n) => n ?? { tone: 'muted', text: t('embeddedCancelled') });
      },
      {
        config_id: CONFIG_ID,
        response_type: 'code',
        override_default_response_type: true,
        extras: { setup: {} },
      }
    );
  }

  if (!embeddedSignupEnabled) return null;

  const busy = phase !== 'idle';
  return (
    <Card>
      <Script
        id="facebook-jssdk"
        src="https://connect.facebook.net/en_US/sdk.js"
        strategy="lazyOnload"
        crossOrigin="anonymous"
        onReady={initSdk}
        onError={() => setSdkFailed(true)}
      />
      <CardHeader>
        <CardTitle className="text-foreground">{t('embeddedTitle')}</CardTitle>
        <CardDescription className="text-muted-foreground">
          {t('embeddedDesc')}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <Button
          onClick={launch}
          disabled={disabled || busy || !sdkReady}
          className="bg-[#1877f2] text-white hover:bg-[#166fe5]"
        >
          {busy || (!sdkReady && !sdkFailed) ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <Link2 className="size-4" />
          )}
          {hasConfig ? t('embeddedReconnectButton') : t('embeddedButton')}
        </Button>
        <p className="text-muted-foreground text-xs" aria-live="polite">
          {sdkFailed
            ? t('embeddedSdkFailed')
            : !sdkReady
              ? t('embeddedLoadingSdk')
              : phase === 'popup'
                ? t('embeddedPopupOpen')
                : phase === 'finishing'
                  ? t('embeddedFinishing')
                  : ''}
        </p>
        {notice && (
          <div
            className={
              'flex items-start gap-2 rounded-md border px-3 py-2 text-sm ' +
              (notice.tone === 'error'
                ? 'border-red-700/50 bg-red-950/30 text-red-100/90'
                : 'border-border bg-muted/40 text-muted-foreground')
            }
          >
            {notice.tone === 'error' && (
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-red-400" />
            )}
            <div className="min-w-0 break-words">
              <p>{notice.text}</p>
              {notice.detail && (
                <p className="mt-1 text-xs opacity-80">{notice.detail}</p>
              )}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
