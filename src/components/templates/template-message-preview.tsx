"use client";

import { useTranslations } from "next-intl";
import type { MessageTemplate } from "@/types";

interface TemplateMessagePreviewProps {
  template: MessageTemplate | null;
  bodyText?: string;
  headerText?: string;
}

export function TemplateMessagePreview({ template, bodyText, headerText }: TemplateMessagePreviewProps) {
  const t = useTranslations("Inbox.templatePicker");

  return (
    <section className="min-w-0 rounded-xl border border-border bg-muted/30 p-4">
      <h3 className="mb-3 text-sm font-medium text-foreground">{t("preview")}</h3>
      <div role="region" aria-label={t("preview")} tabIndex={0} className="max-h-[45dvh] overflow-y-auto overscroll-contain rounded-lg p-1 focus-visible:outline-2 focus-visible:outline-primary lg:max-h-[55dvh]">
        {template ? (
          <div className="space-y-3 rounded-xl bg-card p-4 text-sm text-foreground shadow-sm [overflow-wrap:anywhere]">
            <p className="text-xs text-muted-foreground">{template.name} · {template.language ?? "en_US"}</p>
            {template.header_type === "text" && template.header_content && (
              <p className="whitespace-pre-wrap font-semibold">{headerText ?? template.header_content}</p>
            )}
            {template.header_type && template.header_type !== "text" && (
              <div className="rounded-lg border border-dashed border-border p-4 text-center text-xs uppercase text-muted-foreground">{template.header_type}</div>
            )}
            <p className="whitespace-pre-wrap leading-relaxed">{bodyText ?? template.body_text}</p>
            {template.footer_text && <p className="whitespace-pre-wrap text-xs text-muted-foreground">{template.footer_text}</p>}
            {template.buttons?.map((button, index) => (
              <div key={index} className="rounded-lg border border-border px-3 py-2 text-center text-primary">{button.text}</div>
            ))}
          </div>
        ) : <p className="p-4 text-sm text-muted-foreground">{t("pickTemplate")}</p>}
      </div>
    </section>
  );
}
