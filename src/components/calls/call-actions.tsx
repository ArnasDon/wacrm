"use client";

import { useEffect, useState } from "react";
import { Phone, ShieldCheck } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { useWorkspacePermissions } from "@/hooks/use-workspace-permissions";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { useCallContext } from "./call-provider";

export function CallActions({ conversationId, contactId }: { conversationId: string; contactId: string | null }) {
  const ctx = useCallContext();
  const t = useTranslations("Calls");
  const { accountId } = useAuth();
  const { can } = useWorkspacePermissions();
  const [enabled, setEnabled] = useState(false);
  const [open, setOpen] = useState(false);
  const [skip, setSkip] = useState(false);
  const [busy, setBusy] = useState(false);
  const eligible = Boolean(ctx && accountId && contactId && can("calls.control"));
  useEffect(() => {
    if (!eligible) return;
    const controller = new AbortController();
    void fetch("/api/calls/settings", { signal: controller.signal, cache: "no-store" })
      .then((response) => response.ok ? response.json() : null)
      .then((data) => { if (!controller.signal.aborted) setEnabled(data?.settings?.outbound_enabled === true); })
      .catch(() => {});
    return () => controller.abort();
  }, [accountId, eligible]);

  if (!eligible || !enabled || !ctx) return null;
  async function requestPermission() {
    setBusy(true);
    try {
      const response = await fetch("/api/calls/outbound", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversationId, action: "request_permission" }),
      });
      if (!response.ok) {
        toast.error(t(response.status === 409 ? "requestWindowClosed" : "requestFailed"));
        return;
      }
      const result = await response.json();
      toast.success(t(result.historySaved ? "requestSent" : "requestSentWithoutHistory"));
      setOpen(false);
    } catch {
      toast.error(t("requestFailed"));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Button size="icon" variant="ghost" title={t("outbound")} aria-label={t("outbound")}
        disabled={Boolean(ctx.activeSession || ctx.incomingSession)} onClick={() => { setSkip(false); setOpen(true); }}>
        <Phone className="size-4" />
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogTitle>{t("outbound")}</DialogTitle>
          <label className="flex min-h-11 items-center gap-2 rounded-md border p-3 text-sm">
            <input type="checkbox" checked={skip} onChange={(event) => setSkip(event.target.checked)} />
            {t("skipTranscription")}
          </label>
          <div className="flex flex-wrap gap-2">
            {can("conversations.write") && <Button variant="outline" disabled={busy} onClick={() => void requestPermission()}>
              <ShieldCheck className="size-4" /> {t("requestPermission")}
            </Button>}
            <Button disabled={busy} onClick={() => { setOpen(false); void ctx.dialCall(conversationId, contactId, skip); }}>
              {t("dial")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
