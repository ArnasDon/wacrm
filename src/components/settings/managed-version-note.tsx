'use client';

import { useState, useSyncExternalStore } from 'react';
import { X } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';

const DISMISSED_KEY = 'wacrm:managed-version-note-dismissed';
const MOVE_GUIDE_URL =
  'https://fabulacrm.tech/cloud/from-wacrm?utm_source=wacrm&utm_medium=app&utm_content=settings';

function readDismissed(): boolean {
  try {
    return localStorage.getItem(DISMISSED_KEY) === 'true';
  } catch {
    return false;
  }
}

function subscribeToStorage(onChange: () => void) {
  window.addEventListener('storage', onChange);
  return () => window.removeEventListener('storage', onChange);
}

export function ManagedVersionNote() {
  const t = useTranslations('Settings.overview');
  const wasDismissed = useSyncExternalStore(subscribeToStorage, readDismissed, () => true);
  const [justDismissed, setJustDismissed] = useState(false);

  if (wasDismissed || justDismissed) return null;

  function dismiss() {
    setJustDismissed(true);
    try {
      localStorage.setItem(DISMISSED_KEY, 'true');
    } catch {
      return;
    }
  }

  return (
    <div className="mt-6 flex items-center gap-3 text-sm text-muted-foreground">
      <p className="min-w-0 flex-1">
        {t('managedVersion')}{' '}
        <a
          href={MOVE_GUIDE_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="text-foreground underline underline-offset-4 hover:no-underline"
        >
          {t('managedVersionLink')}
        </a>
      </p>
      <Button variant="ghost" size="icon-sm" onClick={dismiss} aria-label={t('hideManagedVersion')}>
        <X />
      </Button>
    </div>
  );
}
