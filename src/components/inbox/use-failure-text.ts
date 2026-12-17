"use client";

import { useTranslations } from "next-intl";
import type { FailureReason } from "@/lib/inbox/failure-reason";

/** The sentence for why a message was not sent or delivered, if it is known. */
export function useFailureText() {
  const t = useTranslations("Inbox.bubble.reasons");
  const tErrors = useTranslations("Ui.errors");
  return ({ known, meta, error }: FailureReason): string | undefined =>
    known ? t(known) : error ? tErrors(error) : meta && t("meta", { text: meta });
}
