"use client";

// AG LABS: which WhatsApp provider the current account uses (Meta or
// Evolution API). Lets the UI drop Meta-only rules, such as the 24h
// service window, for Evolution accounts. See docs/aglabs/adr/0001.
import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import {
  whatsappProviderOf,
  type WhatsAppProvider,
} from "@/lib/whatsapp/evolution/provider";

/** `null` while loading or when the account has no WhatsApp config yet. */
export function useWhatsAppProvider(): WhatsAppProvider | null {
  const { accountId } = useAuth();
  const [provider, setProvider] = useState<WhatsAppProvider | null>(null);

  useEffect(() => {
    if (!accountId) return;
    let cancelled = false;
    void createClient()
      .from("whatsapp_config")
      .select("phone_number_id, provider")
      .eq("account_id", accountId)
      .maybeSingle()
      .then(({ data }) => {
        if (cancelled) return;
        setProvider(data ? whatsappProviderOf(data) : null);
      });
    return () => {
      cancelled = true;
    };
  }, [accountId]);

  return provider;
}
