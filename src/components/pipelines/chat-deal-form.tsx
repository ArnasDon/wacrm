"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { LoadError } from "@/components/dashboard/load-error";
import { createClient } from "@/lib/supabase/client";
import type { Contact, Deal, Pipeline, PipelineStage } from "@/types";
import { DealForm } from "./deal-form";

interface ChatDealFormProps {
  contact: Contact;
  /** The deal to edit; null creates one for this contact. */
  deal: Deal | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}

/** The deal form where there is no board around: it finds the pipeline and its stages. */
export function ChatDealForm({ contact, deal, open, onOpenChange, onSaved }: ChatDealFormProps) {
  const t = useTranslations("Pipelines.form");
  const [data, setData] = useState<{ pipelines: Pipeline[]; stages: PipelineStage[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [chosen, setChosen] = useState("");

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const db = createClient();
    void Promise.all([
      db.from("pipelines").select("*").order("created_at"),
      db.from("pipeline_stages").select("*").order("position"),
    ]).then(([pipelines, stages]) => {
      if (cancelled) return;
      const error = pipelines.error ?? stages.error;
      if (error) console.error("Failed to load the pipelines:", error.message);
      setFailed(Boolean(error));
      if (!error) setData({ pipelines: pipelines.data as Pipeline[], stages: stages.data as PipelineStage[] });
    });
    return () => {
      cancelled = true;
    };
  }, [open, attempt]);

  const pipelineId = deal?.pipeline_id ?? (chosen || data?.pipelines[0]?.id) ?? "";
  return (
    <DealForm
      open={open}
      onOpenChange={onOpenChange}
      deal={deal}
      contact={contact}
      pipelineId={pipelineId}
      pipelines={data?.pipelines}
      onPipelineChange={setChosen}
      stages={data?.stages.filter((stage) => stage.pipeline_id === pipelineId) ?? []}
      onSaved={onSaved}
      instead={
        data && pipelineId ? null : failed ? (
          <LoadError message={t("pipelineFailed")} retry={t("retry")} onRetry={() => setAttempt((n) => n + 1)} />
        ) : data ? (
          <p className="text-sm text-muted-foreground">{t("noPipeline")}</p>
        ) : (
          <Loader2 className="mx-auto size-5 animate-spin text-muted-foreground" />
        )
      }
    />
  );
}
