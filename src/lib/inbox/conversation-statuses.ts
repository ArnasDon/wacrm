import type { ConversationLeadStage, ConversationStatus } from "@/types";

export const CONVERSATION_STATUS_OPTIONS = [
  { label: "Open", value: "open", color: "text-primary", dotColor: "bg-primary" },
  { label: "Pending", value: "pending", color: "text-amber-400", dotColor: "bg-amber-500" },
  { label: "Closed", value: "closed", color: "text-muted-foreground", dotColor: "bg-muted-foreground" },
] as const satisfies readonly { label: string; value: ConversationStatus; color: string; dotColor: string }[];

export const CONVERSATION_LEAD_STAGE_OPTIONS = [
  { label: "Pending", value: "pending", color: "text-amber-400", dotColor: "bg-amber-500" },
  { label: "InterestedToJoin", value: "interested_to_join", color: "text-blue-400", dotColor: "bg-blue-500" },
  { label: "InterestedToBook", value: "interested_to_book", color: "text-cyan-400", dotColor: "bg-cyan-500" },
  { label: "ReadyToBook", value: "ready_to_book", color: "text-green-400", dotColor: "bg-green-500" },
  { label: "ReadyToJoin", value: "ready_to_join", color: "text-emerald-400", dotColor: "bg-emerald-500" },
  { label: "BookingFollowUp", value: "booking_follow_up", color: "text-orange-400", dotColor: "bg-orange-500" },
  { label: "JoiningFollowUp", value: "joining_follow_up", color: "text-violet-400", dotColor: "bg-violet-500" },
] as const satisfies readonly { label: string; value: ConversationLeadStage; color: string; dotColor: string }[];

export function isConversationLeadStage(value: unknown): value is ConversationLeadStage {
  return typeof value === "string"
    && CONVERSATION_LEAD_STAGE_OPTIONS.some((option) => option.value === value);
}
