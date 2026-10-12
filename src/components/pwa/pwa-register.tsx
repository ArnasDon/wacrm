'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Download, Share, X } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const DISMISS_KEY = 'warcm_pwa_prompt_dismissed';

export function PwaRegister() {
  const t = useTranslations('PWA');
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [showIosPrompt, setShowIosPrompt] = useState(false);
  const [isDismissed, setIsDismissed] = useState(true);

  useEffect(() => {
    // 1. Register service worker
    if ('serviceWorker' in navigator) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('/sw.js').catch((error) => {
          console.warn('[PWA] ServiceWorker registration failed:', error);
        });
      });
    }

    // Check if user already dismissed recently
    const dismissed = localStorage.getItem(DISMISS_KEY);
    if (dismissed) {
      return;
    }

    // Check if already in standalone display mode
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (window.navigator as any).standalone === true;

    if (isStandalone) {
      return;
    }

    queueMicrotask(() => {
      setIsDismissed(false);
    });

    // 2. Listen for Chrome/Android/Desktop install prompt
    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstall);

    // 3. Detect iOS Safari
    const isIos =
      /iPad|iPhone|iPod/.test(navigator.userAgent) &&
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      !(window as any).MSStream;

    if (isIos && !isStandalone) {
      queueMicrotask(() => {
        setShowIosPrompt(true);
      });
    }

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
    };
  }, []);

  const handleInstallClick = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    const { outcome } = await installPrompt.userChoice;
    if (outcome === 'accepted') {
      setInstallPrompt(null);
    }
  };

  const handleDismiss = () => {
    setIsDismissed(true);
    setInstallPrompt(null);
    setShowIosPrompt(false);
    try {
      localStorage.setItem(DISMISS_KEY, 'true');
    } catch {
      // Ignore storage errors
    }
  };

  if (isDismissed || (!installPrompt && !showIosPrompt)) {
    return null;
  }

  return (
    <div className="fixed bottom-4 right-4 z-50 max-w-sm rounded-xl border border-border bg-card/95 p-4 text-card-foreground shadow-lg backdrop-blur-md transition-all animate-in fade-in slide-in-from-bottom-4 duration-300">
      <div className="flex items-start gap-3">
        <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
          {showIosPrompt ? <Share className="size-4" /> : <Download className="size-4" />}
        </div>
        <div className="min-w-0 flex-1">
          <h4 className="text-sm font-semibold tracking-tight">
            {showIosPrompt ? t('iosTitle') : t('installTitle')}
          </h4>
          <p className="mt-1 text-xs text-muted-foreground leading-relaxed">
            {showIosPrompt ? t('iosDesc') : t('installDesc')}
          </p>

          <div className="mt-3 flex items-center gap-2">
            {!showIosPrompt && installPrompt && (
              <Button size="sm" onClick={handleInstallClick} className="h-8 gap-1.5 text-xs">
                <Download className="size-3.5" />
                {t('installButton')}
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              onClick={handleDismiss}
              className="h-8 text-xs text-muted-foreground hover:text-foreground"
            >
              {t('dismiss')}
            </Button>
          </div>
        </div>

        <button
          onClick={handleDismiss}
          type="button"
          aria-label={t('dismiss')}
          className="text-muted-foreground hover:text-foreground transition-colors"
        >
          <X className="size-4" />
        </button>
      </div>
    </div>
  );
}
