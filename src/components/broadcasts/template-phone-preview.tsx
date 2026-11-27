"use client";

import { useTranslations } from "next-intl";
import { ArrowSquareOutIcon as ExternalLink, ImageIcon, PhoneIcon as Phone, ArrowBendUpLeftIcon as Reply } from "@phosphor-icons/react";
import type { MessageTemplate } from "@/types";

type VarMap = Record<string, { type: "static" | "field" | "custom_field"; value: string }>;

/**
 * Live WhatsApp-style preview of the broadcast message. Static values are
 * filled in; field mappings show as {name}-style chips so it is clear they
 * change per recipient; unmapped placeholders stay as {{1}}.
 */
export function TemplatePhonePreview({ template, variables }: { template: MessageTemplate | null; variables: VarMap }) {
  const t = useTranslations("Broadcasts.preview");

  const fill = (text: string) =>
    text.split(/(\{\{[^}]+\}\})/g).map((part, i) => {
      const m = part.match(/^\{\{([^}]+)\}\}$/);
      if (!m) return <span key={i}>{part}</span>;
      const v = variables[m[1]];
      if (v?.value?.trim() && v.type === "static") return <span key={i}>{v.value}</span>;
      return (
        <span key={i} className="rounded bg-sky-100 px-1 text-sky-800">
          {v?.value?.trim() ? `{${v.value}}` : part}
        </span>
      );
    });

  return (
    <div className="rounded-xl border border-border bg-card">
      <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
        <p className="text-[13px] font-medium text-foreground">{t("title")}</p>
        <span className="text-xs text-muted-foreground">WhatsApp</span>
      </div>
      {/* Chat canvas: WhatsApp's beige so the preview reads true to the device. */}
      <div className="min-h-72 rounded-b-xl bg-[#efeae2] p-4">
        {!template ? (
          <p className="pt-24 text-center text-[13px] text-[#54656f]">{t("empty")}</p>
        ) : (
          <div className="max-w-[92%] overflow-hidden rounded-lg rounded-tl-none bg-white text-[13px] leading-snug text-[#111b21] shadow-[0_1px_0.5px_rgb(11_20_26/0.13)]">
            {template.header_type && template.header_type !== "text" && (
              <div className="flex h-28 items-center justify-center bg-[#d1d7db] text-[#54656f]">
                <ImageIcon className="size-6" />
              </div>
            )}
            <div className="space-y-1 px-2.5 pt-2 pb-1.5">
              {template.header_type === "text" && template.header_content && (
                <p className="font-semibold">{fill(template.header_content)}</p>
              )}
              <p className="whitespace-pre-wrap">{fill(template.body_text)}</p>
              {template.footer_text && <p className="text-xs text-[#667781]">{template.footer_text}</p>}
              <p className="text-right text-[10px] text-[#667781]">12:00</p>
            </div>
            {template.buttons?.map((b, i) => (
              <div key={i} className="flex items-center justify-center gap-1.5 border-t border-[#e9edef] py-2 text-[13px] font-medium text-[#027eb5]">
                {b.type === "URL" ? <ExternalLink className="size-3.5" /> : b.type === "PHONE_NUMBER" ? <Phone className="size-3.5" /> : <Reply className="size-3.5" />}
                {b.text}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
