"use client";

import { useState } from "react";

import { isCaptchaSatisfied, turnstileSiteKey } from "@/lib/auth/turnstile";

export interface TurnstileState {
  siteKey: string | null;
  token: string | null;
  widgetKey: number;
  isSatisfied: boolean;
  setToken: (token: string | null) => void;
  reset: () => void;
}

export function useTurnstile(): TurnstileState {
  const siteKey = turnstileSiteKey();
  const [token, setToken] = useState<string | null>(null);
  const [widgetKey, setWidgetKey] = useState(0);

  const reset = () => {
    setToken(null);
    setWidgetKey((current) => current + 1);
  };

  return {
    siteKey,
    token,
    widgetKey,
    isSatisfied: isCaptchaSatisfied(siteKey, token),
    setToken,
    reset,
  };
}
