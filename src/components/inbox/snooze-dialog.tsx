"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { MOBILE_DIALOG_SHEET } from "@/components/layout/mobile-sheet";
import { useBackToClose } from "@/lib/inbox/back-layers";
import { fromWallTime } from "@/lib/i18n/time-zone";
import { createClient } from "@/lib/supabase/client";

interface Props {
  conversationId: string;
  accountId: string;
  onClose: () => void;
  onScheduled: (date: string) => void;
}

export function SnoozeDialog({ conversationId, accountId, onClose, onScheduled }: Props) {
  const t = useTranslations("Mobile");
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  useBackToClose(true, onClose);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    const date = fromWallTime(value);
    if (!Number.isFinite(date.getTime()) || date.getTime() <= Date.now()) {
      toast.error(t("futureDate"));
      return;
    }
    setBusy(true);
    try {
      const due = date.toISOString();
      const { data, error } = await createClient().from("conversations")
        .update({ status: "pending", snoozed_until: due }).eq("account_id", accountId).eq("id", conversationId).select("id").maybeSingle();
      if (error || !data) throw new Error("Could not snooze conversation");
      onScheduled(due);
      onClose();
    } catch {
      toast.error(t("snoozeError"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent className={MOBILE_DIALOG_SHEET}>
        <DialogHeader><DialogTitle>{t("snooze")}</DialogTitle><DialogDescription>{t("snoozeDescription")}</DialogDescription></DialogHeader>
        <form className="space-y-4" onSubmit={save}>
          <label className="flex flex-col gap-2 text-sm">{t("resumeAt")}<Input type="datetime-local" value={value} onChange={(event) => setValue(event.target.value)} required disabled={busy} /></label>
          <DialogFooter><Button disabled={!value || busy} type="submit">{t("schedule")}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
