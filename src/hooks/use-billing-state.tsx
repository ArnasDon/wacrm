'use client';

import { createContext, useCallback, useContext, useEffect, useState } from 'react';

import type { BillingState } from '@/lib/billing/state';

interface BillingContextValue {
  state: BillingState | null;
  loading: boolean;
  reload: () => void;
}

const BillingContext = createContext<BillingContextValue>({
  state: null,
  loading: true,
  reload: () => {},
});

/**
 * The workspace's billing (GET /api/billing/me), loaded once per
 * dashboard visit and shared by the paywall, the alert banner and
 * Settings → Billing. A failed load leaves `state` null: callers then
 * show the app as usual rather than locking anyone out.
 */
export function BillingStateProvider({ enabled, children }: { enabled: boolean; children: React.ReactNode }) {
  const [state, setState] = useState<BillingState | null>(null);
  const [loading, setLoading] = useState(true);
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    fetch('/api/billing/me', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .catch(() => null)
      .then((body) => {
        if (cancelled) return;
        setState(body as BillingState | null);
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, version]);

  return (
    <BillingContext.Provider value={{ state, loading: enabled && loading, reload }}>
      {children}
    </BillingContext.Provider>
  );
}

export function useBillingState() {
  return useContext(BillingContext);
}
