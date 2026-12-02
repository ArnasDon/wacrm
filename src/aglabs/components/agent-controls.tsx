"use client";

// AG LABS: small controls shared by the agent's setup and settings panel.
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { memberLabel } from "@/lib/account/members";
import type { AccountMember } from "@/aglabs/agent/use-agent";

const QUEUE = "__queue__";

/** Who gets the conversation when the agent can't answer: "" is the team queue. */
export function HandoffSelect({
  value,
  onChange,
  members,
  disabled,
  compact,
}: {
  value: string;
  onChange: (userId: string) => void;
  members: AccountMember[];
  disabled?: boolean;
  compact?: boolean;
}) {
  const member = members.find((m) => m.user_id === value);
  const label = !value ? "A fila da equipe" : member ? memberLabel(member) : "Atendente";
  return (
    <Select value={value || QUEUE} onValueChange={(v) => onChange(!v || v === QUEUE ? "" : String(v))} disabled={disabled}>
      <SelectTrigger
        size={compact ? "sm" : "default"}
        aria-label="Passar a conversa para"
        className={cn(
          compact ? "h-7 max-w-36 border-0 bg-transparent px-1.5 text-xs text-muted-foreground shadow-none" : "w-full"
        )}
      >
        <SelectValue>{label}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={QUEUE}>A fila da equipe</SelectItem>
        {members.map((m) => (
          <SelectItem key={m.user_id} value={m.user_id}>
            {memberLabel(m)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

const LIMITS = [1, 2, 3, 4, 5, 6, 8, 10, 15, 20];

/** Replies the agent sends per conversation before handing it over (1-20). */
export function ReplyLimitSelect({
  value,
  onChange,
  disabled,
}: {
  value: number;
  onChange: (n: number) => void;
  disabled?: boolean;
}) {
  const options = LIMITS.includes(value) ? LIMITS : [...LIMITS, value].sort((a, b) => a - b);
  return (
    <Select value={String(value)} onValueChange={(v) => v && onChange(Number(v))} disabled={disabled}>
      <SelectTrigger
        size="sm"
        aria-label="Respostas por conversa"
        className="h-7 border-0 bg-transparent px-1.5 text-xs text-muted-foreground shadow-none"
      >
        <SelectValue>{value}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {options.map((n) => (
          <SelectItem key={n} value={String(n)}>
            {n}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
