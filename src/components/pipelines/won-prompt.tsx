"use client";

import { useState } from "react";
import { Loader2, Trophy } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { createClient } from "@/lib/supabase/client";

/**
 * A deal that reaches the last column is not won by itself: the stage and the
 * result are two things. Asks, so none stays open there unnoticed (UX-006).
 */
export function WonPrompt({
  deal,
  onClose,
  onWon,
}: {
  deal: { id: string; title: string } | null;
  onClose: () => void;
  onWon: () => void;
}) {
  const t = useTranslations("Pipelines.form");
  const [saving, setSaving] = useState(false);
  // Kept while the dialog fades out, so it does not empty before closing.
  const [shown, setShown] = useState(deal);
  if (deal && deal !== shown) setShown(deal);

  async function markWon() {
    if (!deal) return;
    setSaving(true);
    const { data, error } = await createClient()
      .from("deals")
      .update({ status: "won", closed_at: new Date().toISOString() })
      .eq("id", deal.id)
      .select("id")
      .maybeSingle();
    setSaving(false);
    if (error || !data) {
      toast.error(t("toastFailedStatus"));
      return;
    }
    toast.success(t("toastMarkedWon"));
    onWon();
    onClose();
  }

  return (
    <Dialog open={deal !== null} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="bg-popover border-border sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{t("wonPromptTitle")}</DialogTitle>
          <DialogDescription className="wrap-anywhere">
            {t("wonPromptDesc", { title: shown?.title ?? "" })}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="bg-popover border-border">
          <Button variant="outline" onClick={onClose} disabled={saving}>
            {t("leaveOpen")}
          </Button>
          <Button onClick={markWon} disabled={saving}>
            {saving ? <Loader2 className="animate-spin" /> : <Trophy />}
            {t("markAsWon")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
