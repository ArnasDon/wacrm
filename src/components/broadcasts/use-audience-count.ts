'use client';

import { useEffect, useState } from 'react';

import { createClient } from '@/lib/supabase/client';
import {
  isAudienceComplete,
  resolveAudience,
  type AudienceConfig,
} from './audience';

/** Typing a filter value should not launch a full read per keystroke. */
const SETTLE_MS = 250;

/**
 * Live size of an audience, counted with the same function that sends.
 * `count` stays null until it is known; a failed read is never shown as 0.
 */
export function useAudienceCount(audience: AudienceConfig, enabled = true) {
  const [result, setResult] = useState<{ count: number | null } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const active = enabled && isAudienceComplete(audience);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      let count: number | null = null;
      try {
        count = (await resolveAudience(createClient(), audience)).length;
      } catch (err) {
        console.error('Failed to count the audience:', err);
      }
      if (!cancelled) setResult({ count });
    }, SETTLE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      setResult(null);
    };
  }, [audience, active, attempt]);

  return {
    count: active ? (result?.count ?? null) : null,
    loading: active && result === null,
    failed: active && result !== null && result.count === null,
    retry: () => setAttempt((n) => n + 1),
  };
}
