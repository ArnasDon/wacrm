"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useWorkspacePermissions } from "@/hooks/use-workspace-permissions";

interface TranscriptDetails {
  id: string;
  canExport: boolean;
  canDelete: boolean;
  transcript: {
    state: "processing" | "available" | "partial" | "unavailable" | "deleted";
    summary_state: "idle" | "pending" | "available" | "failed";
    transcript_text: string | null;
    summary_text: string | null;
  } | null;
}

export function TranscriptPanel({ call, conversation }: { call: string; conversation: string }) {
  const t = useTranslations("Calls");
  const { can } = useWorkspacePermissions();
  const [details, setDetails] = useState<TranscriptDetails | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const allowed = can("transcripts.read_own") || can("transcripts.read_team");
  const url = `/api/calls/transcript?${new URLSearchParams({ call, conversation })}`;

  useEffect(() => {
    if (!expanded || !allowed) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function fetchDetails() {
      try {
        const response = await fetch(url, { signal: controller.signal, cache: "no-store" });
        const data = response.ok ? await response.json() as TranscriptDetails : null;
        if (!controller.signal.aborted) {
          setDetails(data);
          timer = setTimeout(() => void fetchDetails(), 5000);
        }
      } catch {
        if (!controller.signal.aborted) timer = setTimeout(() => void fetchDetails(), 5000);
      }
    }
    void fetchDetails();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [allowed, expanded, url]);

  if (!allowed) return null;
  async function remove(id: string) {
    const response = await fetch(`/api/calls/transcript?id=${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => null);
    if (!response?.ok) toast.error(t("deleteFailed"));
    else setDetails(null);
    setConfirm(false);
  }
  const transcript = details?.transcript;
  return (
    <div className="mx-auto max-w-xl rounded-md px-3 pb-2 text-sm">
      <Button size="sm" variant="ghost" onClick={() => { setDetails(null); setExpanded(!expanded); }}
        aria-expanded={expanded}>{t("transcript")}</Button>
      {expanded && (
        <div className="space-y-2 rounded-lg border bg-card p-3">
          <p role="status">{t(transcript?.state ?? "unavailable")}</p>
          {transcript?.summary_text && (
            <div><h4 className="font-semibold">{t("summary")}</h4><div className="whitespace-pre-wrap break-words">{transcript.summary_text}</div></div>
          )}
          {transcript?.summary_state === "pending" && <p>{t("summaryPending")}</p>}
          {transcript?.summary_state === "failed" && <p>{t("summaryFailed")}</p>}
          {transcript?.transcript_text && <div className="max-h-80 overflow-y-auto whitespace-pre-wrap break-words">{transcript.transcript_text}</div>}
          {details && (
            <div className="flex flex-wrap gap-2">
              {details.canExport && transcript?.transcript_text && <a className="underline" href={`${url}&export=1`}>{t("exportTranscript")}</a>}
              {details.canDelete && transcript && transcript.state !== "deleted" && (
                confirm ? <Button size="sm" variant="destructive" onClick={() => void remove(details.id)}>{t("confirmDeleteTranscript")}</Button>
                  : <Button size="sm" variant="outline" onClick={() => setConfirm(true)}>{t("deleteTranscript")}</Button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
