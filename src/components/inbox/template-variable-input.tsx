"use client";

import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import type { Contact } from "@/types";
import { Input } from "@/components/ui/input";
import { contactFieldToken } from '@/lib/inbox/template-contact-values';

export type TemplateRecipient = Partial<Pick<Contact, "name" | "phone" | "email" | "company">>;
export const TEMPLATE_CONTACT_FIELDS = ["name", "phone", "email", "company"] as const;

export function templateContactFieldValue(recipient: TemplateRecipient | null | undefined, field: string): string {
  if (!TEMPLATE_CONTACT_FIELDS.some(candidate => candidate === field)) return "";
  return recipient?.[field as typeof TEMPLATE_CONTACT_FIELDS[number]]?.trim() ?? "";
}

export function TemplateVariableInput({ value, onChange, recipient, placeholder, label, perContact = false }: {
  value: string;
  onChange: (value: string) => void;
  recipient?: TemplateRecipient | null;
  placeholder: string;
  label: string;
  perContact?: boolean;
}) {
  const t = useTranslations("Broadcasts.wizard.personalize");
  const inputId = useId();
  const [field, setField] = useState("static");
  return (
    <div className="space-y-2">
      <label htmlFor={inputId} className="text-xs text-popover-foreground">{label}</label>
      <select aria-label={label + " - " + t("contactField")} value={field}
        onChange={event => {
          const next = event.target.value;
          setField(next);
          onChange(next === "static" ? "" : perContact ? contactFieldToken(next) : templateContactFieldValue(recipient, next));
        }}
        className="h-9 w-full rounded-md border border-border bg-muted px-3 text-sm text-foreground">
        <option value="static">{t("typeStatic")}</option>
        {(recipient || perContact) && TEMPLATE_CONTACT_FIELDS.map(candidate => (
          <option key={candidate} value={candidate} disabled={!perContact && !templateContactFieldValue(recipient, candidate)}>
            {t("fieldMap." + candidate)}
          </option>
        ))}
      </select>
      <Input id={inputId} value={value} onChange={event => { setField("static"); onChange(event.target.value); }}
        placeholder={placeholder} required
        className="border-border bg-muted text-foreground placeholder:text-muted-foreground" />
    </div>
  );
}
