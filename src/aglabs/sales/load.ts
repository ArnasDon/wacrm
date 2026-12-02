// AG LABS: reads what computeInsights needs, through the caller's client
// (RLS keeps it inside the account; the account filter is explicit too).
// Bounded queries: the briefing must stay fast on big accounts.
import type { SupabaseClient } from "@supabase/supabase-js";
import { INTENT_WORDS, WINDOW_DAYS, STALLED_DAYS, INSIGHT_LIST_SIZE, computeInsights, OPEN_DEALS_LISTED, type ConversationRow, type DealRow, type Insights, type OpenDeal, type PipelineStages, type SalesStats } from "./insights";

const DAY = 86_400_000;
const MAX_DEALS = 1000;
const MAX_CONVERSATIONS = 1000;
const MAX_INTENT = 300;
const DEAL_FIELDS = "id, title, value, currency, status, stage_id, pipeline_id, conversation_id, created_at, updated_at, closed_at, expected_close_date, contact:contacts(id, name, phone)";

interface SalesMetrics {
  awaitingReply: number;
  stalledCount: number;
  stats: Omit<SalesStats, "windowDays">;
}

type Contact = { id: string; name: string | null; phone: string | null } | null;
const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null));

export async function loadInsights(db: SupabaseClient, accountId: string, now = new Date()): Promise<Insights> {
  const windowStart = new Date(now.getTime() - Math.max(WINDOW_DAYS, 400) * DAY).toISOString();
  const intentStart = new Date(now.getTime() - 14 * DAY).toISOString();
  const intentFilter = INTENT_WORDS.map((w) => `content_text.ilike.%${w}%`).join(",");

  const stalledBefore = new Date(now.getTime() - STALLED_DAYS * DAY).toISOString();
  const [metrics, stalled, deals, stages, conversations, intent] = await Promise.all([
    db.rpc("aglabs_sales_metrics", {
      p_account_id: accountId,
      p_window_start: new Date(now.getTime() - WINDOW_DAYS * DAY).toISOString(),
      p_stalled_before: stalledBefore,
    }),
    db.from("deals")
      .select(DEAL_FIELDS)
      .eq("account_id", accountId)
      .eq("status", "open")
      .lte("updated_at", stalledBefore)
      .order("value", { ascending: false })
      .order("updated_at")
      .order("id")
      .limit(INSIGHT_LIST_SIZE),
    db
      .from("deals")
      .select(DEAL_FIELDS)
      .eq("account_id", accountId)
      // Open deals of any age; closed ones only as far back as reactivation looks.
      .or(`status.eq.open,updated_at.gte.${windowStart}`)
      .order("updated_at", { ascending: false })
      .limit(MAX_DEALS),
    db.from("pipeline_stages").select("id, name, position, pipeline_id, pipeline:pipelines!inner(account_id, name)").eq("pipeline.account_id", accountId),
    db
      .from("conversations")
      .select("id, status, last_message_text, last_message_at, last_inbound_at, last_reply_at, contact:contacts(id, name, phone)")
      .eq("account_id", accountId)
      .order("last_message_at", { ascending: false, nullsFirst: false })
      .limit(MAX_CONVERSATIONS),
    db
      .from("messages")
      .select("conversation_id, conversation:conversations!inner(account_id)")
      .eq("conversation.account_id", accountId)
      .eq("sender_type", "customer")
      .gte("created_at", intentStart)
      .or(intentFilter)
      .limit(MAX_INTENT),
  ]);
  for (const result of [metrics, stalled, deals, stages, conversations, intent]) {
    if (result.error) throw result.error;
  }
  if (!metrics.data) throw new Error("Missing sales metrics");
  const exact = metrics.data as SalesMetrics;

  const byPipeline = new Map<string, { id: string; name: string; position: number }[]>();
  const pipelineNames = new Map<string, string>();
  for (const s of stages.data ?? []) {
    const pipeline = one(s.pipeline as { name: string } | { name: string }[] | null);
    if (pipeline?.name) pipelineNames.set(s.pipeline_id, pipeline.name);
    const list = byPipeline.get(s.pipeline_id) ?? [];
    list.push({ id: s.id, name: s.name, position: s.position });
    byPipeline.set(s.pipeline_id, list);
  }
  const stageInfo = new Map<string, { name: string; position: number; total: number }>();
  for (const list of byPipeline.values()) {
    list.sort((a, b) => a.position - b.position);
    list.forEach((s, i) => stageInfo.set(s.id, { name: s.name, position: i, total: list.length }));
  }

  const toDealRow = (d: NonNullable<typeof deals.data>[number]): DealRow => ({
    id: d.id,
    title: d.title,
    value: Number(d.value) || 0,
    currency: d.currency,
    status: d.status,
    stage: stageInfo.get(d.stage_id) ?? null,
    contact: one(d.contact as Contact | Contact[]),
    conversationId: d.conversation_id,
    createdAt: d.created_at,
    updatedAt: d.updated_at,
    closedAt: d.closed_at,
    expectedCloseDate: d.expected_close_date,
  });
  const convRows: ConversationRow[] = (conversations.data ?? []).map((c) => ({
    id: c.id,
    status: c.status,
    contact: one(c.contact as Contact | Contact[]),
    lastMessageText: c.last_message_text,
    lastMessageAt: c.last_message_at,
    lastInboundAt: c.last_inbound_at,
    lastReplyAt: c.last_reply_at,
  }));

  const insights = computeInsights({
    now,
    deals: (deals.data ?? []).map(toDealRow),
    stalledDeals: (stalled.data ?? []).map(toDealRow),
    conversations: convRows,
    intentConversationIds: [...new Set((intent.data ?? []).map((m) => m.conversation_id as string))],
  });
  // Stalled deals first (Tom talks about them), then the most recently touched.
  const openRows = [...(stalled.data ?? []), ...(deals.data ?? []).filter((d) => d.status === "open")];
  const seen = new Set<string>();
  const openDeals: OpenDeal[] = [];
  for (const d of openRows) {
    if (seen.has(d.id) || openDeals.length >= OPEN_DEALS_LISTED) continue;
    seen.add(d.id);
    const contact = one(d.contact as Contact | Contact[]);
    openDeals.push({
      dealId: d.id,
      title: d.title,
      contactName: contact?.name?.trim() || contact?.phone || "Contato sem nome",
      pipelineId: d.pipeline_id,
      stage: stageInfo.get(d.stage_id)?.name ?? null,
    });
  }
  const listed = new Set(openDeals.map((d) => d.pipelineId));
  const pipelines: PipelineStages[] = [...byPipeline.entries()]
    .filter(([id]) => listed.has(id))
    .map(([id, list]) => ({ id, name: pipelineNames.get(id) ?? "Funil", stages: list.map(({ id, name }) => ({ id, name })) }));
  return { ...insights, ...exact, stats: { ...exact.stats, windowDays: WINDOW_DAYS }, openDeals, pipelines };
}

// Each assistant message reads the facts again; a short cache per account
// keeps a conversation from repeating the same queries every few seconds.
const TTL_MS = 60_000;
const MAX_CACHED = 200;
const cache = new Map<string, { at: number; value: Promise<Insights> }>();

export function loadInsightsCached(db: SupabaseClient, accountId: string): Promise<Insights> {
  const hit = cache.get(accountId);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
  const value = loadInsights(db, accountId);
  value.catch(() => {
    if (cache.get(accountId)?.value === value) cache.delete(accountId);
  });
  cache.set(accountId, { at: Date.now(), value });
  if (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value as string);
  return value;
}
