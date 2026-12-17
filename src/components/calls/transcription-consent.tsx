"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useWorkspacePermissions } from "@/hooks/use-workspace-permissions";
import { createClient } from "@/lib/supabase/client";
import { deleteRetainedTranscripts } from "./retained-transcripts";

export function TranscriptionConsent({ contactId }: { contactId: string }) {
  const { can } = useWorkspacePermissions();
  const t = useTranslations("Calls");
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<"granted" | "notGranted">("notGranted");
  const [purpose, setPurpose] = useState("");
  const [busy, setBusy] = useState(false);
  // Transcripts kept after a withdrawal. Nobody deletes them but the team.
  const [retained, setRetained] = useState(0);
  const [confirming, setConfirming] = useState(false);
  const canDelete = can("transcripts.delete") && (can("transcripts.read_team") || can("transcripts.read_own"));
  const change = (next: boolean) => {
    setOpen(next);
    setRetained(0);
    setConfirming(false);
  };

  async function deleteRetained() {
    setBusy(true);
    let deleted = 0;
    try {
      deleted = await deleteRetainedTranscripts(createClient(), contactId);
    } catch {
      // Counted below: whatever is left is still there.
    }
    setBusy(false);
    setConfirming(false);
    const left = retained - deleted;
    setRetained(left);
    if (left > 0) toast.error(t("retainedLeft", { count: left }));
    else {
      toast.success(t("retainedDeleted"));
      change(false);
    }
  }

  useEffect(() => {
    if (!open) return;
    const ctrl = new AbortController();
    void fetch(`/api/calls/consent?contact=${contactId}`, { signal: ctrl.signal, cache: "no-store" })
      .then((response) => response.ok ? response.json() : null)
      .then((payload) => {
        if (ctrl.signal.aborted) return;
        const consent = payload?.consent;
        setStatus(consent?.granted && (!consent.valid_until || new Date(consent.valid_until) > new Date()) ? "granted" : "notGranted");
        setPurpose(consent?.purpose ?? "");
      }).catch(() => {});
    return () => ctrl.abort();
  }, [contactId, open]);

  if (!can("contacts.write")) return null;
  return (
    <Dialog open={open} onOpenChange={change}>
      <Button variant="outline" size="sm" onClick={() => change(true)}>{t("consent")}</Button>
      <DialogContent>
        <DialogTitle>{t("consent")}</DialogTitle>
        <p className="text-sm text-muted-foreground">{t(status)}</p>
        {retained > 0 ? (
          <div className="space-y-3">
            <p role="status" className="bg-warning/10 text-warning rounded-md p-3 text-sm">
              {t("retained", { count: retained })} {!canDelete && t("retainedNoPermission")}
            </p>
            <div className="flex flex-wrap gap-2">
              {canDelete && (confirming
                ? <Button variant="destructive" disabled={busy} onClick={() => void deleteRetained()}>{t("confirmDeleteTranscript")}</Button>
                : <Button variant="outline" onClick={() => setConfirming(true)}>{t("deleteRetained", { count: retained })}</Button>)}
              <Button variant="ghost" disabled={busy} onClick={() => change(false)}>{t("keepRetained")}</Button>
            </div>
          </div>
        ) : <form className="space-y-3" onSubmit={async (event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          const granted = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "grant";
          setBusy(true);
          try {
            const response = await fetch("/api/calls/consent", { method: "POST", headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ contactId, granted, source: data.get("source"), reference: data.get("reference"), purpose }) });
            if (!response.ok) throw new Error();
            const result = await response.json().catch(() => null);
            toast.success(t("saved"));
            if (!granted && result?.retained > 0) {
              setStatus("notGranted");
              setRetained(result.retained);
            } else change(false);
          } catch {
            toast.error(t("saveFailed"));
          } finally {
            setBusy(false);
          }
        }}>
          <label className="block text-sm">{t("evidenceSource")}<Input name="source" required maxLength={100} /></label>
          <label className="block text-sm">{t("evidenceReference")}<Input name="reference" required maxLength={250} /></label>
          <label className="block text-sm">{t("purpose")}<Input name="purpose" value={purpose} onChange={(event) => setPurpose(event.target.value)} required maxLength={250} /></label>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" value="grant" disabled={busy}>{t("recordGrant")}</Button>
            <Button type="submit" value="revoke" variant="outline" disabled={busy}>{t("recordRevocation")}</Button>
          </div>
        </form>}
      </DialogContent>
    </Dialog>
  );
}
