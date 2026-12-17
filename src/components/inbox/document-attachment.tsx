"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { FileText, LoaderCircle } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button, buttonVariants } from "@/components/ui/button";
import { useBackToClose } from "@/lib/inbox/back-layers";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

function PdfLoading() {
  const t = useTranslations("Inbox.bubble");
  return (
    <p role="status" className="flex h-full items-center justify-center gap-2 p-4">
      <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
      {t("pdfLoading")}
    </p>
  );
}

const PdfPages = dynamic(() => import("./pdf-pages").then(({ PdfPages }) => PdfPages), {
  ssr: false,
  loading: PdfLoading,
});

type DocumentKind = "pdf" | "link" | "unknown";

function storageAttachment(url: string): URL | null {
  try {
    const parsed = new URL(url);
    const projectUrl = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL || "");
    if (
      parsed.origin === projectUrl.origin &&
      parsed.pathname.startsWith("/storage/v1/object/public/chat-media/")
    ) {
      return parsed;
    }
  } catch {
    // A relative/invalid URL is not a URL from this project's bucket.
  }
  return null;
}

function classifyDocument(url: string, label: string): DocumentKind {
  if (url.startsWith("/api/whatsapp/media/")) {
    return /\.pdf$/i.test(label.trim()) ? "pdf" : "unknown";
  }

  const storage = storageAttachment(url);
  if (!storage) return "link";
  if (/\.pdf$/i.test(storage.pathname) || /\.pdf$/i.test(label.trim())) return "pdf";
  return /\.[a-z\d]{1,10}$/i.test(storage.pathname) ? "link" : "unknown";
}

function useDocumentKind(url: string, label: string) {
  const hint = classifyDocument(url, label);
  const [metadata, setMetadata] = useState<{ url: string; kind: DocumentKind }>();

  useEffect(() => {
    if (hint !== "unknown") return;
    const controller = new AbortController();
    const check = async () => {
      try {
        const response = await fetch(url, { method: "HEAD", signal: controller.signal });
        const mime = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
        if (!controller.signal.aborted) {
          setMetadata({ url, kind: response.ok && mime === "application/pdf" ? "pdf" : "link" });
        }
      } catch {
        if (!controller.signal.aborted) setMetadata({ url, kind: "link" });
      }
    };
    void check();
    return () => controller.abort();
  }, [hint, url]);

  return hint === "unknown" && metadata?.url === url ? metadata.kind : hint;
}

const attachmentClass =
  "flex max-w-full items-center gap-2 rounded-lg bg-muted/50 px-3 py-2 text-left text-sm hover:bg-muted";

export function DocumentAttachment({ url, label }: { url: string; label: string }) {
  const t = useTranslations("Inbox.bubble");
  const kind = useDocumentKind(url, label);
  const [open, setOpen] = useState(false);
  useBackToClose(open, () => setOpen(false));
  const file = (
    <>
      <FileText className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
      <span className="truncate">{label}</span>
    </>
  );

  if (kind === "unknown") {
    return (
      <div className={attachmentClass} aria-busy="true">
        {file}
        <LoaderCircle className="ml-auto size-4 shrink-0 animate-spin" aria-hidden="true" />
      </div>
    );
  }

  if (kind === "link") {
    return (
      <a href={url} target="_blank" rel="noopener noreferrer" className={attachmentClass}>
        {file}
      </a>
    );
  }

  const downloadUrl = storageAttachment(url);
  if (downloadUrl) downloadUrl.searchParams.set("download", label);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger type="button" className={attachmentClass} aria-label={t("pdfOpen", { label })}>
        {file}
      </DialogTrigger>
      <DialogContent
        showCloseButton={false}
        className="h-dvh max-h-dvh max-w-none grid-rows-[auto_minmax(0,1fr)] gap-0 rounded-none p-0 sm:h-[90dvh] sm:w-[95vw] sm:max-w-6xl sm:rounded-xl"
      >
        <div className="flex min-w-0 items-center justify-between gap-2 border-b px-3 py-2 sm:px-4">
          <DialogTitle className="min-w-0 truncate leading-normal">{label}</DialogTitle>
          <div className="flex shrink-0 gap-1">
            <a
              className={buttonVariants({ variant: "ghost", size: "sm" })}
              href={downloadUrl?.toString() || url}
              download
              rel="noopener"
            >
              {t("download")}
            </a>
            <DialogClose render={<Button variant="ghost" size="sm" />}>
              {t("close")}
            </DialogClose>
          </div>
        </div>
        {open && <PdfPages key={url} url={url} />}
      </DialogContent>
    </Dialog>
  );
}
