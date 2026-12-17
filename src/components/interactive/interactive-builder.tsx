"use client";

import { useId, useState, type ReactNode } from "react";
import { Plus, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { slugify } from "@/components/flows/shared";
import { INTERACTIVE_LIMITS } from "@/lib/whatsapp/meta-api";
import {
  validateInteractivePayload,
  type InteractiveButtonsPayload,
  type InteractiveListPayload,
  type InteractiveMessagePayload,
} from "@/lib/whatsapp/interactive";
import { interactiveErrorCode } from "./interactive-errors";
import { InteractivePreview } from "./interactive-preview";

// ------------------------------------------------------------
// Blank payload factories — used to seed a fresh builder and to
// switch kind without losing the shared body/header/footer.
// ------------------------------------------------------------

/**
 * Generate an id that doesn't collide with any already in use. A plain
 * count-based id (`btn_${length+1}`) regenerates an existing id after a
 * middle item is removed, which then trips the duplicate-id validator and
 * silently blocks sending. Increment past any taken id instead.
 */
function nextId(existing: string[], prefix: string): string {
  const taken = new Set(existing);
  let n = existing.length + 1;
  while (taken.has(`${prefix}${n}`)) n++;
  return `${prefix}${n}`;
}

export function blankButtonsPayload(): InteractiveButtonsPayload {
  return {
    kind: "buttons",
    body: "",
    buttons: [{ id: "btn_1", title: "" }],
  };
}

/** `buttonLabel` is what the customer reads on the list's opening button. */
export function blankListPayload(buttonLabel = "Menu"): InteractiveListPayload {
  return {
    kind: "list",
    body: "",
    button_label: buttonLabel,
    sections: [{ title: "", rows: [{ id: "row_1", title: "" }] }],
  };
}

interface InteractiveBuilderProps {
  value: InteractiveMessagePayload;
  onChange: (payload: InteractiveMessagePayload) => void;
  /** Show the live WhatsApp-style preview beside the form. Default true. */
  showPreview?: boolean;
  /** Opening-button label for a list made by switching kind. */
  listButtonLabel?: string;
}

/**
 * Controlled builder for a WhatsApp interactive message (reply buttons
 * or list). Enforces Meta's char limits inline (maxLength + counters)
 * and surfaces a single validation error via `validateInteractivePayload`
 * — the same check the server runs before sending. Shared by the inbox
 * composer, the automation Send node, and the quick-replies manager.
 */
export function InteractiveBuilder({
  value,
  onChange,
  showPreview = true,
  listButtonLabel,
}: InteractiveBuilderProps) {
  const t = useTranslations("Interactive");
  const [advanced, setAdvanced] = useState(false);
  const validation = validateInteractivePayload(value);
  const problem = validation.ok ? null : interactiveErrorCode(validation.error);

  const setField = (patch: Partial<InteractiveMessagePayload>) =>
    onChange({ ...value, ...patch } as InteractiveMessagePayload);

  const switchKind = (kind: "buttons" | "list") => {
    if (kind === value.kind) return;
    const shared = { body: value.body, header: value.header, footer: value.footer };
    onChange(
      kind === "buttons"
        ? { ...blankButtonsPayload(), ...shared }
        : { ...blankListPayload(listButtonLabel ?? t("defaultListButton")), ...shared },
    );
  };

  return (
    <div className="flex flex-col gap-4 md:flex-row">
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        {/* Kind toggle */}
        <div role="group" aria-label={t("kind")} className="flex gap-2">
          <KindButton
            active={value.kind === "buttons"}
            label={t("replyButtons")}
            onClick={() => switchKind("buttons")}
          />
          <KindButton
            active={value.kind === "list"}
            label={t("list")}
            onClick={() => switchKind("list")}
          />
        </div>

        <Field label={t("body")} counter={`${value.body.length}/${INTERACTIVE_LIMITS.bodyMaxLength}`}>
          {(id) => (
            <Textarea
              id={id}
              value={value.body}
              maxLength={INTERACTIVE_LIMITS.bodyMaxLength}
              onChange={(e) => setField({ body: e.target.value })}
              placeholder={t("bodyPlaceholder")}
              className="min-h-20 bg-muted text-foreground"
            />
          )}
        </Field>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <Field
            label={t("header")}
            counter={`${(value.header ?? "").length}/${INTERACTIVE_LIMITS.headerTextMaxLength}`}
          >
            {(id) => (
              <Input
                id={id}
                value={value.header ?? ""}
                maxLength={INTERACTIVE_LIMITS.headerTextMaxLength}
                onChange={(e) => setField({ header: e.target.value })}
                className="bg-muted text-foreground"
              />
            )}
          </Field>
          <Field
            label={t("footer")}
            counter={`${(value.footer ?? "").length}/${INTERACTIVE_LIMITS.footerMaxLength}`}
          >
            {(id) => (
              <Input
                id={id}
                value={value.footer ?? ""}
                maxLength={INTERACTIVE_LIMITS.footerMaxLength}
                onChange={(e) => setField({ footer: e.target.value })}
                className="bg-muted text-foreground"
              />
            )}
          </Field>
        </div>

        {value.kind === "buttons" ? (
          <ButtonsEditor value={value} onChange={onChange} advanced={advanced} />
        ) : (
          <ListEditor value={value} onChange={onChange} advanced={advanced} />
        )}

        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          <input
            type="checkbox"
            checked={advanced}
            onChange={(e) => setAdvanced(e.target.checked)}
            className="h-3.5 w-3.5 accent-primary"
          />
          {t("showIds")}
        </label>

        <p aria-live="polite" className="text-xs text-destructive empty:hidden">
          {problem ? t(`errors.${problem.code}`, { limit: problem.limit ?? 0 }) : null}
        </p>
      </div>

      {showPreview && (
        <div className="flex shrink-0 flex-col gap-1.5 md:w-[280px]">
          <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
            {t("preview")}
          </span>
          <div className="rounded-lg bg-muted/40 p-3">
            <InteractivePreview payload={value} />
          </div>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------
// Buttons editor
// ------------------------------------------------------------

function ButtonsEditor({
  value,
  onChange,
  advanced,
}: {
  value: InteractiveButtonsPayload;
  onChange: (p: InteractiveMessagePayload) => void;
  advanced: boolean;
}) {
  const t = useTranslations("Interactive");
  const buttons = value.buttons;
  const update = (idx: number, patch: Partial<InteractiveButtonsPayload["buttons"][number]>) =>
    onChange({
      ...value,
      buttons: buttons.map((b, i) => (i === idx ? { ...b, ...patch } : b)),
    });
  const add = () =>
    onChange({
      ...value,
      buttons: [
        ...buttons,
        { id: nextId(buttons.map((b) => b.id), "btn_"), title: "" },
      ],
    });
  const remove = (idx: number) =>
    onChange({ ...value, buttons: buttons.filter((_, i) => i !== idx) });

  return (
    <fieldset className="min-w-0">
      <legend className="mb-2 text-xs text-muted-foreground">
        {t("buttons", { count: buttons.length, max: INTERACTIVE_LIMITS.maxButtons })}
      </legend>
      <div className="flex flex-col gap-2">
        {buttons.map((b, i) => (
          <div
            key={i}
            className="flex items-center gap-2 rounded-md border border-border bg-muted/40 p-2"
          >
            {advanced && (
              <Input
                value={b.id}
                aria-label={t("buttonId", { n: i + 1 })}
                onChange={(e) => update(i, { id: slugify(e.target.value, `btn_${i + 1}`) })}
                placeholder={t("idPlaceholder")}
                className="w-28 bg-muted font-mono text-xs"
              />
            )}
            <Input
              value={b.title}
              aria-label={t("buttonLabel", { n: i + 1 })}
              maxLength={INTERACTIVE_LIMITS.buttonTitleMaxLength}
              onChange={(e) => update(i, { title: e.target.value })}
              placeholder={t("buttonPlaceholder")}
              className="min-w-0 flex-1 bg-muted"
            />
            <span aria-hidden className="w-10 shrink-0 text-right text-[10px] text-muted-foreground">
              {b.title.length}/{INTERACTIVE_LIMITS.buttonTitleMaxLength}
            </span>
            {buttons.length > 1 && (
              <IconButton
                label={t("removeButton", { n: i + 1 })}
                size="sm"
                onClick={() => remove(i)}
                className="text-destructive hover:bg-destructive/10 hover:text-destructive"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </IconButton>
            )}
          </div>
        ))}
      </div>
      {buttons.length < INTERACTIVE_LIMITS.maxButtons && (
        <Button variant="ghost" size="sm" onClick={add} className="mt-2">
          <Plus className="h-3.5 w-3.5" />
          {t("addButton")}
        </Button>
      )}
    </fieldset>
  );
}

// ------------------------------------------------------------
// List editor
// ------------------------------------------------------------

function ListEditor({
  value,
  onChange,
  advanced,
}: {
  value: InteractiveListPayload;
  onChange: (p: InteractiveMessagePayload) => void;
  advanced: boolean;
}) {
  const t = useTranslations("Interactive");
  const sections = value.sections;
  const totalRows = sections.reduce((n, s) => n + s.rows.length, 0);
  const allRowIds = () => sections.flatMap((s) => s.rows.map((r) => r.id));

  const updateSection = (sIdx: number, patch: Partial<InteractiveListPayload["sections"][number]>) =>
    onChange({
      ...value,
      sections: sections.map((s, i) => (i === sIdx ? { ...s, ...patch } : s)),
    });
  const updateRow = (
    sIdx: number,
    rIdx: number,
    patch: Partial<InteractiveListPayload["sections"][number]["rows"][number]>,
  ) =>
    onChange({
      ...value,
      sections: sections.map((s, i) =>
        i === sIdx
          ? { ...s, rows: s.rows.map((r, j) => (j === rIdx ? { ...r, ...patch } : r)) }
          : s,
      ),
    });
  const addRow = (sIdx: number) =>
    onChange({
      ...value,
      sections: sections.map((s, i) =>
        i === sIdx
          ? { ...s, rows: [...s.rows, { id: nextId(allRowIds(), "row_"), title: "" }] }
          : s,
      ),
    });
  const removeRow = (sIdx: number, rIdx: number) =>
    onChange({
      ...value,
      sections: sections.map((s, i) =>
        i === sIdx ? { ...s, rows: s.rows.filter((_, j) => j !== rIdx) } : s,
      ),
    });
  const addSection = () =>
    onChange({
      ...value,
      sections: [
        ...sections,
        { title: "", rows: [{ id: nextId(allRowIds(), "row_"), title: "" }] },
      ],
    });
  const removeSection = (sIdx: number) =>
    onChange({ ...value, sections: sections.filter((_, i) => i !== sIdx) });

  return (
    <div className="flex flex-col gap-3">
      <Field label={t("listButtonLabel")} counter={`${value.button_label.length}/${INTERACTIVE_LIMITS.buttonTitleMaxLength}`}>
        {(id) => (
          <Input
            id={id}
            value={value.button_label}
            maxLength={INTERACTIVE_LIMITS.buttonTitleMaxLength}
            onChange={(e) => onChange({ ...value, button_label: e.target.value })}
            className="bg-muted text-foreground"
          />
        )}
      </Field>

      <p className="text-xs text-muted-foreground">
        {t("rows", { count: totalRows, max: INTERACTIVE_LIMITS.maxListRowsTotal })}
      </p>

      {sections.map((section, sIdx) => (
        <div key={sIdx} className="rounded-md border border-border bg-muted/40 p-2">
          <div className="mb-2 flex items-center gap-2">
            <Input
              value={section.title ?? ""}
              aria-label={t("sectionTitle", { n: sIdx + 1 })}
              onChange={(e) => updateSection(sIdx, { title: e.target.value })}
              placeholder={t("sectionPlaceholder")}
              className="min-w-0 flex-1 bg-muted text-xs"
            />
            {sections.length > 1 && (
              <IconButton
                label={t("removeSection", { n: sIdx + 1 })}
                size="sm"
                onClick={() => removeSection(sIdx)}
                className="text-destructive hover:bg-destructive/10 hover:text-destructive"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </IconButton>
            )}
          </div>
          <div className="flex flex-col gap-2">
            {section.rows.map((row, rIdx) => (
              <div key={rIdx} className="rounded border border-border bg-card p-2">
                <div className="flex items-center gap-2">
                  {advanced && (
                    <Input
                      value={row.id}
                      aria-label={t("rowId", { n: rIdx + 1 })}
                      onChange={(e) =>
                        updateRow(sIdx, rIdx, { id: slugify(e.target.value, `row_${rIdx + 1}`) })
                      }
                      placeholder={t("idPlaceholder")}
                      className="w-24 bg-muted font-mono text-xs"
                    />
                  )}
                  <Input
                    value={row.title}
                    aria-label={t("rowTitle", { n: rIdx + 1 })}
                    maxLength={INTERACTIVE_LIMITS.listRowTitleMaxLength}
                    onChange={(e) => updateRow(sIdx, rIdx, { title: e.target.value })}
                    placeholder={t("rowPlaceholder")}
                    className="min-w-0 flex-1 bg-muted"
                  />
                  <span aria-hidden className="w-10 shrink-0 text-right text-[10px] text-muted-foreground">
                    {row.title.length}/{INTERACTIVE_LIMITS.listRowTitleMaxLength}
                  </span>
                  {totalRows > 1 && (
                    <IconButton
                      label={t("removeRow", { n: rIdx + 1 })}
                      size="sm"
                      onClick={() => removeRow(sIdx, rIdx)}
                      className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </IconButton>
                  )}
                </div>
                <Input
                  value={row.description ?? ""}
                  aria-label={t("rowDescription", { n: rIdx + 1 })}
                  maxLength={INTERACTIVE_LIMITS.listRowDescriptionMaxLength}
                  onChange={(e) => updateRow(sIdx, rIdx, { description: e.target.value })}
                  placeholder={t("descriptionPlaceholder")}
                  className="mt-2 bg-muted text-xs"
                />
              </div>
            ))}
          </div>
          {totalRows < INTERACTIVE_LIMITS.maxListRowsTotal && (
            <Button variant="ghost" size="sm" onClick={() => addRow(sIdx)} className="mt-2">
              <Plus className="h-3.5 w-3.5" />
              {t("addRow")}
            </Button>
          )}
        </div>
      ))}

      {sections.length < INTERACTIVE_LIMITS.maxListSections &&
        totalRows < INTERACTIVE_LIMITS.maxListRowsTotal && (
          <Button variant="ghost" size="sm" onClick={addSection}>
            <Plus className="h-3.5 w-3.5" />
            {t("addSection")}
          </Button>
        )}
    </div>
  );
}

// ------------------------------------------------------------
// Small presentational helpers
// ------------------------------------------------------------

function KindButton({
  active,
  label,
  onClick,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "flex-1 rounded-md border px-3 py-1.5 text-sm font-medium transition-colors pointer-coarse:min-h-11",
        active
          ? "border-primary bg-primary/10 text-primary"
          : "border-border bg-muted text-muted-foreground hover:text-foreground",
      )}
    >
      {label}
    </button>
  );
}

/** Label tied to its control, with the character counter beside it. */
function Field({
  label,
  counter,
  children,
}: {
  label: string;
  counter?: string;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <label htmlFor={id} className="text-xs text-muted-foreground">{label}</label>
        {counter && <span aria-hidden className="text-[10px] text-muted-foreground">{counter}</span>}
      </div>
      {children(id)}
    </div>
  );
}
