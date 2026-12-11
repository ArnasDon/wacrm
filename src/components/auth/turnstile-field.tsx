"use client";

import { useEffect, useRef, useState } from "react";
import Script from "next/script";
import { useTranslations } from "next-intl";

import type { TurnstileState } from "@/hooks/use-turnstile";
import { TURNSTILE_SCRIPT_SRC, type TurnstileAction } from "@/lib/auth/turnstile";

interface TurnstileRenderOptions {
  sitekey: string;
  action: TurnstileAction;
  callback: (token: string) => void;
  "expired-callback": () => void;
  "error-callback": () => void;
}

interface TurnstileApi {
  render: (container: HTMLElement, options: TurnstileRenderOptions) => string;
  remove: (widgetId: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

interface TurnstileWidgetProps {
  siteKey: string;
  action: TurnstileAction;
  onToken: (token: string | null) => void;
}

function TurnstileWidget({ siteKey, action, onToken }: TurnstileWidgetProps) {
  const t = useTranslations("SignupProtection");
  const containerRef = useRef<HTMLDivElement>(null);
  const [isScriptReady, setIsScriptReady] = useState(false);
  const [hasFailed, setHasFailed] = useState(false);

  useEffect(() => {
    const container = containerRef.current;
    const turnstile = window.turnstile;
    if (!isScriptReady || !container || !turnstile) return;
    const widgetId = turnstile.render(container, {
      sitekey: siteKey,
      action,
      callback: (token) => {
        setHasFailed(false);
        onToken(token);
      },
      "expired-callback": () => onToken(null),
      "error-callback": () => {
        setHasFailed(true);
        onToken(null);
      },
    });
    return () => turnstile.remove(widgetId);
  }, [isScriptReady, siteKey, action, onToken]);

  return (
    <div className="flex flex-col items-center gap-2">
      <Script
        src={TURNSTILE_SCRIPT_SRC}
        onReady={() => setIsScriptReady(true)}
        onError={() => setHasFailed(true)}
      />
      <div ref={containerRef} role="group" aria-label={t("captchaLabel")} />
      {hasFailed && (
        <p className="text-xs text-destructive">{t("captchaFailed")}</p>
      )}
    </div>
  );
}

export function TurnstileField({
  captcha,
  action,
}: {
  captcha: TurnstileState;
  action: TurnstileAction;
}) {
  if (!captcha.siteKey) return null;
  return (
    <TurnstileWidget
      key={captcha.widgetKey}
      siteKey={captcha.siteKey}
      action={action}
      onToken={captcha.setToken}
    />
  );
}
