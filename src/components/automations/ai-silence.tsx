"use client"

import { useTranslations } from "next-intl"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

/** Triggers that answer customer messages: while one is active the AI stays quiet. */
const SILENCING_TRIGGERS: readonly string[] = ["new_message_received", "keyword_match"]

export function silencesAi(triggerType: string): boolean {
  return SILENCING_TRIGGERS.includes(triggerType)
}

/**
 * Whether turning this automation on would stop the AI in every chat: only if
 * the AI is answering right now. When it cannot be known (offline, no
 * permission) nothing is held back; the rule itself does not change.
 */
export async function activationSilencesAi(triggerType: string): Promise<boolean> {
  if (!silencesAi(triggerType)) return false
  try {
    const res = await fetch("/api/ai/status", { cache: "no-store" })
    if (!res.ok) return false
    const body = (await res.json()) as { state?: string }
    return body.state === "active"
  } catch {
    return false
  }
}

export function AiSilenceDialog({
  open,
  onConfirm,
  onCancel,
}: {
  open: boolean
  onConfirm: () => void
  onCancel: () => void
}) {
  const t = useTranslations("Automations.aiSilence")
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onCancel()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" onClick={onCancel}>
            {t("cancel")}
          </Button>
          <Button onClick={onConfirm}>{t("confirm")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
