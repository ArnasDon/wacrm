"use client";

// AG LABS: which WhatsApp provider the current account uses (Meta or
// Evolution API). Lets the UI drop Meta-only rules, such as the 24h
// service window, for Evolution accounts. See docs/aglabs/adr/0001.
// Many components ask at once, so one lookup per account is shared for a
// short while instead of each one querying the database.
import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import {
  whatsappProviderOf,
  type WhatsAppProvider,
} from "@/lib/whatsapp/evolution/provider";

const CACHE_MS = 30_000;
const cache = new Map<
  string,
  { at: number; value: Promise<WhatsAppProvider | null> }
>();

function lookup(accountId: string): Promise<WhatsAppProvider | null> {
  const hit = cache.get(accountId);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const value = Promise.resolve(
    createClient()
      .from("whatsapp_config")
      .select("phone_number_id, provider")
      .eq("account_id", accountId)
      .maybeSingle()
  ).then(({ data }) => (data ? whatsappProviderOf(data) : null));
  cache.set(accountId, { at: Date.now(), value });
  // A failed or empty lookup is not kept: the account may connect next.
  value
    .then((p) => {
      if (!p) cache.delete(accountId);
    })
    .catch(() => cache.delete(accountId));
  return value;
}

/** `null` while loading or when the account has no WhatsApp config yet. */
export function useWhatsAppProvider(): WhatsAppProvider | null {
  return useWhatsAppProviderState().provider;
}

/**
 * The provider and whether it is known yet, for screens whose copy and
 * buttons differ by provider (Meta's "Sincronizar da Meta" must not flash
 * on a QR code account while the lookup runs).
 */
export function useWhatsAppProviderState(): {
  provider: WhatsAppProvider | null;
  loading: boolean;
} {
  const { accountId } = useAuth();
  const [state, setState] = useState<{ accountId: string | null; provider: WhatsAppProvider | null }>({
    accountId: null,
    provider: null,
  });

  useEffect(() => {
    if (!accountId) return;
    let cancelled = false;
    lookup(accountId)
      .then((p) => {
        if (!cancelled) setState({ accountId, provider: p });
      })
      .catch(() => {
        if (!cancelled) setState({ accountId, provider: null });
      });
    return () => {
      cancelled = true;
    };
  }, [accountId]);

  const known = !!accountId && state.accountId === accountId;
  // No account yet: nothing to look up (callers wait for the account themselves).
  return { provider: known ? state.provider : null, loading: !!accountId && !known };
}
