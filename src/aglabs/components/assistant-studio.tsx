"use client";

// AG LABS: the assistant studio (#35). Name, shape, eyes and color, with a
// live preview. Used in the onboarding and in a dialog from the dock.
import { useState } from "react";
import { toast } from "sonner";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { useAssistant } from "@/aglabs/assistant/context";
import {
  COLORS,
  DEFAULT_LOOK,
  EYES,
  NAME_MAX,
  SHAPES,
  normalizeLook,
  type AssistantLook,
} from "@/aglabs/assistant/look";
import { AssistantAvatar } from "./assistant-avatar";

interface StudioProps {
  value: AssistantLook;
  onChange: (look: AssistantLook) => void;
  /** Hide the big preview when the screen already shows one. */
  hidePreview?: boolean;
}

export function AssistantStudio({ value, onChange, hidePreview }: StudioProps) {
  const set = (patch: Partial<AssistantLook>) => onChange({ ...value, ...patch });
  return (
    <div className="flex flex-col gap-5">
      {!hidePreview && (
        <div className="flex justify-center py-2">
          <AssistantAvatar size={96} look={value} />
        </div>
      )}

      <div className="flex flex-col gap-2">
        <Label htmlFor="aglabs-assistant-name">Nome</Label>
        <Input
          id="aglabs-assistant-name"
          value={value.name}
          maxLength={NAME_MAX}
          onChange={(e) => set({ name: e.target.value })}
          placeholder={DEFAULT_LOOK.name}
        />
      </div>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-medium">Formato</legend>
        <div className="grid grid-cols-6 gap-2">
          {SHAPES.map((s) => (
            <Choice
              key={s.id}
              label={s.label}
              selected={value.shape === s.id}
              onClick={() => set({ shape: s.id })}
            >
              <AssistantAvatar size={36} decorative look={{ ...value, shape: s.id }} />
            </Choice>
          ))}
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-medium">Olhos</legend>
        <div className="grid grid-cols-5 gap-2">
          {EYES.map((e) => (
            <Choice
              key={e.id}
              label={e.label}
              selected={value.eyes === e.id}
              onClick={() => set({ eyes: e.id })}
            >
              <AssistantAvatar size={36} decorative look={{ ...value, eyes: e.id }} />
            </Choice>
          ))}
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-medium">Cor</legend>
        <div className="flex flex-wrap gap-2">
          {COLORS.map((c) => (
            <button
              key={c.value}
              type="button"
              title={c.label}
              aria-label={c.label}
              aria-pressed={value.color === c.value}
              onClick={() => set({ color: c.value })}
              className={cn(
                "flex size-8 items-center justify-center rounded-full ring-offset-2 ring-offset-background transition",
                value.color === c.value ? "ring-2 ring-foreground" : "hover:scale-110"
              )}
              style={{ backgroundColor: c.value }}
            >
              {value.color === c.value && <Check className="size-4 text-white" />}
            </button>
          ))}
        </div>
      </fieldset>
    </div>
  );
}

function Choice({
  label,
  selected,
  onClick,
  children,
}: {
  label: string;
  selected: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={selected}
      onClick={onClick}
      className={cn(
        "flex aspect-square items-center justify-center rounded-xl border transition",
        selected ? "border-foreground bg-muted" : "border-transparent hover:bg-muted"
      )}
    >
      {children}
    </button>
  );
}

export function AssistantStudioDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { profile, save } = useAssistant();
  const [draft, setDraft] = useState<AssistantLook | null>(null);
  const [saving, setSaving] = useState(false);
  const look = draft ?? normalizeLook(profile);

  const close = (next: boolean) => {
    if (!next) setDraft(null);
    onOpenChange(next);
  };

  const submit = async () => {
    setSaving(true);
    try {
      await save(normalizeLook(look));
      toast.success("Assistente atualizado");
      close(false);
    } catch (err) {
      console.error("[aglabs/assistant] save failed", err);
      toast.error("Não foi possível salvar. Tente de novo.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Personalizar assistente</DialogTitle>
          <DialogDescription>Vale para toda a equipe da empresa.</DialogDescription>
        </DialogHeader>
        <AssistantStudio value={look} onChange={setDraft} />
        <DialogFooter>
          <Button variant="ghost" onClick={() => close(false)}>
            Cancelar
          </Button>
          <Button onClick={submit} disabled={saving}>
            {saving ? "Salvando…" : "Salvar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
