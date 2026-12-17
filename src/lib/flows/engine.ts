/**
 * Flow runner.
 *
 * The single entry point `dispatchInboundToFlows` is called by the
 * WhatsApp webhook on every inbound message *for an account that has
 * opted into the Flows beta*. It decides whether the message belongs
 * to an active conversation flow (advance it) or matches the entry
 * trigger of an active flow (start a new run) — and reports back to
 * the webhook so the webhook knows whether to also fire automations.
 *
 * Architecture in a sentence: the runner walks the customer through
 * a DB-stored node graph, suspending only at nodes that need
 * customer input. Each tap or text reply wakes it back up.
 *
 * What lives here vs elsewhere:
 *   - Pure decision logic (which button matched, where to advance to,
 *     when to fallback) — here.
 *   - DB shape (table reads/writes) — here.
 *   - Meta API calls — `meta-send.ts` (engineSendInteractive*).
 *   - Policy resolution (reprompt vs handoff vs end) — `fallback.ts`.
 *   - Type definitions — `types.ts`.
 *
 * Concurrency model:
 *   - One message at a time per run: whoever attends a reply claims the run
 *     (`claim_flow_run`) and the next one waits its turn, then is read
 *     against wherever the run is by then.
 *   - The pointer moves BEFORE the node acts (`enter_flow_node`), so a
 *     process that dies after sending never sends that node again.
 *   - Idempotency on `meta_message_id`, checked while holding the claim:
 *     protects against Meta's retries.
 *   - Partial unique index `idx_one_active_run_per_contact`: two
 *     simultaneous starts for the same contact collide; the second
 *     INSERT raises 23505 and the runner catches & exits.
 */

import { supabaseAdmin } from "@/lib/supabase/admin";
import { log, withLogContext } from "@/lib/observability/log";
import {
  engineSendInteractiveButtons,
  engineSendInteractiveList,
  engineSendMedia,
  engineSendText,
} from "./meta-send";
import { decideFallback, resolveFallbackPolicy } from "./fallback";
import { isCommercialIntake } from "@/lib/ai/commercial-intake";
import { sendAccountPush } from "@/lib/push/deliver";
import { addContactTagAndDispatch } from "@/lib/contacts/tag-events";
import { removeContactTag } from "@/lib/contacts/tag-write";
import {
  type CollectInputNodeConfig,
  type ConditionNodeConfig,
  type DispatchInboundInput,
  type DispatchInboundResult,
  type FlowNodeRow,
  type FlowRow,
  type FlowRunRow,
  type ParsedInbound,
  type SendButtonsNodeConfig,
  type SendListNodeConfig,
  type SendMediaNodeConfig,
  type SendMessageNodeConfig,
  type SetTagNodeConfig,
  type StartNodeConfig,
  type KeywordTriggerConfig,
} from "./types";

// ============================================================
// Pure helpers — extracted so engine.test.ts can exercise them
// without a Supabase / Meta mock.
// ============================================================

/**
 * Given a node + the customer's reply_id, return the next_node_key
 * to advance to, or `null` if no option matches.
 */
export function matchReplyId(
  node: { node_type: string; config: Record<string, unknown> },
  reply_id: string,
): string | null {
  if (node.node_type === "send_buttons") {
    const cfg = node.config as unknown as SendButtonsNodeConfig;
    const hit = cfg.buttons?.find((b) => b.reply_id === reply_id);
    return hit?.next_node_key ?? null;
  }
  if (node.node_type === "send_list") {
    const cfg = node.config as unknown as SendListNodeConfig;
    for (const section of cfg.sections ?? []) {
      const hit = section.rows?.find((r) => r.reply_id === reply_id);
      if (hit) return hit.next_node_key;
    }
    return null;
  }
  return null;
}

/**
 * Case-insensitive contains/exact match against a list of keywords.
 * Used by the trigger evaluator. Stable enough that the v3 builder
 * UI can preview matches by passing canned strings.
 */
export function matchesKeywordTrigger(
  text: string,
  cfg: KeywordTriggerConfig,
): boolean {
  if (!text || !cfg.keywords?.length) return false;
  const matchType = cfg.match_type ?? "contains";
  const haystack = cfg.case_sensitive ? text : text.toLowerCase();
  for (const raw of cfg.keywords) {
    if (!raw) continue;
    const needle = cfg.case_sensitive ? raw : raw.toLowerCase();
    if (matchType === "exact" ? haystack === needle : haystack.includes(needle)) {
      return true;
    }
  }
  return false;
}

/**
 * Evaluate a `condition` node's predicate against the current run
 * state. Exported pure for unit testing — the engine wraps it with a
 * DB lookup for `tag` / `contact_field` subjects.
 */
export function evaluateConditionPredicate(args: {
  operator: ConditionNodeConfig["operator"];
  /**
   * Resolved value of the subject. `undefined` means the subject is
   * absent (no var with that key / no such tag / contact field is
   * null). Pure function: caller does the DB lookup.
   */
  subjectValue: string | undefined;
  /** The configured comparison value, when applicable. */
  configValue: string | undefined;
}): boolean {
  switch (args.operator) {
    case "present":
      return args.subjectValue !== undefined && args.subjectValue !== "";
    case "absent":
      return args.subjectValue === undefined || args.subjectValue === "";
    case "equals":
      if (args.subjectValue === undefined) return false;
      return args.subjectValue === (args.configValue ?? "");
    case "contains":
      if (args.subjectValue === undefined) return false;
      return args.subjectValue.includes(args.configValue ?? "");
  }
}

// ============================================================
// DB I/O — wrapped in tiny helpers so the dispatch flow stays
// readable. Errors surface as thrown — the entry point catches.
// ============================================================

type AdminClient = ReturnType<typeof supabaseAdmin>;

/** A run as stored, plus the claim columns of migration 080. */
type Run = FlowRunRow & { lease_token?: string | null };

/** Longer than any single send; renewed on every node. */
const LEASE_SECONDS = 60;
/** Past a whole lease, so a message outlives a holder that died. */
const TURN_WAIT_MS = (LEASE_SECONDS + 15) * 1000;
const TURN_POLL_MS = 250;
/** Messages one customer reply can set off. Each node sends at most once. */
const MAX_SENDS_PER_TURN = 20;

/** Waits for a reply before going on. */
const WAITS_FOR_REPLY = new Set(["send_buttons", "send_list", "collect_input"]);
const SENDS = new Set([...WAITS_FOR_REPLY, "send_message", "send_media"]);

async function loadActiveRunForContact(
  db: AdminClient,
  accountId: string,
  contactId: string,
): Promise<(Run & { fallback_policy: unknown }) | null> {
  // The partial unique index `idx_one_active_run_per_contact` makes a
  // second active run impossible; .limit(1) is forgiving if manual SQL
  // ever created one.
  const { data, error } = await db
    .from("flow_runs")
    .select("*, flows ( fallback_policy )")
    .eq("account_id", accountId)
    .eq("contact_id", contactId)
    .eq("status", "active")
    .order("started_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  const { flows, ...run } = data as unknown as Run & { flows: { fallback_policy: unknown } | null };
  return { ...run, fallback_policy: flows?.fallback_policy ?? null };
}

interface Turn {
  run: Run;
  /** The run went on to another node between arriving and getting the turn. */
  moved: boolean;
}

/**
 * Claims the contact's active run for this message. While another message is
 * being attended it waits, so a tap made during a send is read right after it
 * instead of being lost or racing it. `null`: no active run. `ended`: there
 * was one, and it finished while this message waited.
 */
async function takeTurn(
  db: AdminClient,
  accountId: string,
  contactId: string,
): Promise<Turn | { ended: string } | null> {
  const deadline = Date.now() + TURN_WAIT_MS;
  const token = crypto.randomUUID();
  let first: Run | null = null;
  for (;;) {
    const active = await loadActiveRunForContact(db, accountId, contactId);
    if (!active) return first ? { ended: first.id } : null;

    // Not left to the cron alone: an old menu must not swallow a new message.
    const { on_timeout_hours } = resolveFallbackPolicy(active.fallback_policy);
    if (!first && Date.now() - Date.parse(active.last_advanced_at) >= on_timeout_hours * 3_600_000) {
      const { data: expired, error } = await db.rpc("expire_flow_runs", {
        p_account: accountId,
        p_contact: contactId,
      });
      if (error) throw new Error(error.message);
      if (Number(expired) > 0) return null;
    }

    first ??= active;
    const { data, error } = await db.rpc("claim_flow_run", {
      p_run: active.id,
      p_token: token,
      p_lease_seconds: LEASE_SECONDS,
    });
    if (error) throw new Error(error.message);
    const claimed = (data as Run[] | null)?.[0];
    if (claimed) {
      return { run: claimed, moved: claimed.id !== first.id || claimed.last_advanced_at !== first.last_advanced_at };
    }
    if (Date.now() > deadline) throw new Error("the flow run stayed busy");
    await new Promise((resolve) => setTimeout(resolve, TURN_POLL_MS));
  }
}

async function releaseTurn(db: AdminClient, run: Run): Promise<void> {
  const { error } = await db
    .from("flow_runs")
    .update({ lease_token: null, lease_until: null })
    .eq("id", run.id)
    .eq("lease_token", run.lease_token ?? "");
  // It expires by itself; until then the next message waits.
  if (error) log.error("flow.release_failed", { flow_run_id: run.id, error });
}

/** Moves the pointer to `nodeKey` and renews the claim. False: not ours any more. */
async function enterNode(db: AdminClient, run: Run, nodeKey: string): Promise<boolean> {
  const { data, error } = await db.rpc("enter_flow_node", {
    p_run: run.id,
    p_token: run.lease_token,
    p_node: nodeKey,
    p_lease_seconds: LEASE_SECONDS,
  });
  if (error) throw new Error(error.message);
  if (data) run.current_node_key = nodeKey;
  return Boolean(data);
}

async function loadFlow(
  db: AdminClient,
  flowId: string,
): Promise<FlowRow | null> {
  const { data, error } = await db
    .from("flows")
    .select("*")
    .eq("id", flowId)
    .maybeSingle();
  if (error) {
    throw new Error(error.message);
  }
  return (data as FlowRow | null) ?? null;
}

/**
 * Load every node of a flow in one round trip and key them by
 * `node_key`. The advance loop is then in-memory — a 5-node
 * auto-advancing chain costs one SELECT, not five.
 *
 * Throws on error: an empty map would read as "every node was deleted"
 * and end the run for a hiccup of the database.
 */
async function loadAllNodes(
  db: AdminClient,
  flowId: string,
): Promise<Map<string, FlowNodeRow>> {
  const { data, error } = await db
    .from("flow_nodes")
    .select("*")
    .eq("flow_id", flowId);
  if (error) {
    throw new Error(error.message);
  }
  const map = new Map<string, FlowNodeRow>();
  for (const row of (data ?? []) as FlowNodeRow[]) {
    map.set(row.node_key, row);
  }
  return map;
}

async function logEvent(
  db: AdminClient,
  flowRunId: string,
  event_type:
    | "started"
    | "node_entered"
    | "message_sent"
    | "reply_received"
    | "fallback_fired"
    | "handoff"
    | "timeout"
    | "error"
    | "completed",
  node_key: string | null,
  payload: Record<string, unknown> = {},
): Promise<void> {
  const { error } = await db.from("flow_run_events").insert({
    flow_run_id: flowRunId,
    event_type,
    node_key,
    payload,
  });
  if (error) {
    // Logging failure is non-fatal — surface but don't throw.
    log.error("flow.event_not_saved", { flow_run_id: flowRunId, code: event_type, error });
  }
}

/**
 * Idempotency check — has an event with this Meta message_id (the one
 * that started a run, or a reply) already been recorded for any of the
 * contact's flow runs? If yes, the inbound is a duplicate (Meta retry) and we
 * exit without re-advancing.
 *
 * Implementation note: scoped to runs belonging to this user/contact
 * so the lookup is cheap (the index on flow_run_events(flow_run_id,
 * event_type) plus the small set of runs per contact).
 */
async function isDuplicateInbound(
  db: AdminClient,
  accountId: string,
  contactId: string,
  metaMessageId: string,
): Promise<boolean> {
  // Fetch ALL run ids for this contact in this account (active +
  // historical). Bounded by how many flows the customer has been
  // through — small.
  const { data: runs, error: runsErr } = await db
    .from("flow_runs")
    .select("id")
    .eq("account_id", accountId)
    .eq("contact_id", contactId);
  if (runsErr) throw new Error(runsErr.message);
  if (!runs?.length) return false;
  const runIds = runs.map((r) => (r as { id: string }).id);

  const { count, error } = await db
    .from("flow_run_events")
    .select("id", { count: "exact", head: true })
    .in("flow_run_id", runIds)
    .in("event_type", ["started", "reply_received"])
    .filter("payload->>meta_message_id", "eq", metaMessageId);
  if (error) throw new Error(error.message);
  return (count ?? 0) > 0;
}

async function findEntryFlow(
  db: AdminClient,
  accountId: string,
  message: ParsedInbound,
  isFirstInbound: boolean,
): Promise<FlowRow | null> {
  // Only text messages can match an entry trigger. Interactive replies
  // are responses to existing prompts; they never start a new flow.
  if (message.kind !== "text") return null;

  // Pull all active flows for this account. Active set is bounded
  // (the builder discourages double-trigger overlap; partial index
  // makes the lookup index-supported).
  const { data: flows, error } = await db
    .from("flows")
    .select("*")
    .eq("account_id", accountId)
    .eq("status", "active")
    .order("created_at", { ascending: true });
  if (error) throw new Error(error.message);

  const typed = flows as FlowRow[];
  for (const flow of typed) {
    if (flow.trigger_type === "keyword") {
      if (matchesKeywordTrigger(
        message.text,
        flow.trigger_config as KeywordTriggerConfig,
      )) {
        return flow;
      }
    } else if (flow.trigger_type === "first_inbound_message" && isFirstInbound) {
      return flow;
    }
    // 'manual' triggers do not auto-start from inbound messages.
  }
  return null;
}

// ============================================================
// Node executors — each handles ONE node type. send_buttons and
// send_list also persist `last_prompt_message_id` so the inbox
// thread can quote the prompt the customer is replying to.
// ============================================================

/** Stashes the prompt on the run so the inbox can quote it. */
async function rememberPrompt(db: AdminClient, run: Run, wamid: string): Promise<void> {
  const { data: msg, error } = await db
    .from("messages")
    .select("id")
    .eq("message_id", wamid)
    .eq("conversation_id", run.conversation_id!)
    .maybeSingle();
  const { error: runErr } = await db
    .from("flow_runs")
    .update({ last_prompt_message_id: (msg as { id: string } | null)?.id ?? null })
    .eq("id", run.id);
  // The prompt is out: only the quote is missing.
  if (error || runErr) log.warn("flow.prompt_not_linked", { flow_run_id: run.id, error: error ?? runErr });
}

async function sendButtonsAndSuspend(
  db: AdminClient,
  run: Run,
  node: FlowNodeRow,
): Promise<{ outcome: "advanced"; node_key: string }> {
  const cfg = node.config as unknown as SendButtonsNodeConfig;
  const { whatsapp_message_id } = await engineSendInteractiveButtons({
    accountId: run.account_id,
    userId: run.user_id,
    conversationId: run.conversation_id!,
    contactId: run.contact_id!,
    bodyText: cfg.text,
    headerText: cfg.header_text,
    footerText: cfg.footer_text,
    buttons: cfg.buttons.map((b) => ({ id: b.reply_id, title: b.title })),
  });
  await logEvent(db, run.id, "message_sent", node.node_key, {
    node_type: "send_buttons",
    whatsapp_message_id,
  });
  await rememberPrompt(db, run, whatsapp_message_id);
  return { outcome: "advanced", node_key: node.node_key };
}

async function sendListAndSuspend(
  db: AdminClient,
  run: Run,
  node: FlowNodeRow,
): Promise<{ outcome: "advanced"; node_key: string }> {
  const cfg = node.config as unknown as SendListNodeConfig;
  const { whatsapp_message_id } = await engineSendInteractiveList({
    accountId: run.account_id,
    userId: run.user_id,
    conversationId: run.conversation_id!,
    contactId: run.contact_id!,
    bodyText: cfg.text,
    buttonLabel: cfg.button_label,
    headerText: cfg.header_text,
    footerText: cfg.footer_text,
    sections: cfg.sections.map((s) => ({
      title: s.title,
      rows: s.rows.map((r) => ({
        id: r.reply_id,
        title: r.title,
        description: r.description,
      })),
    })),
  });
  await logEvent(db, run.id, "message_sent", node.node_key, {
    node_type: "send_list",
    whatsapp_message_id,
  });
  await rememberPrompt(db, run, whatsapp_message_id);
  return { outcome: "advanced", node_key: node.node_key };
}

/**
 * Send a buttons / list prompt. A failed send ends the run with an error
 * event, like `send_message`, instead of escaping to the webhook and
 * leaving the customer inside a flow that never asked them anything.
 */
async function sendPromptOrFail(
  db: AdminClient,
  run: Run,
  node: FlowNodeRow,
): Promise<boolean> {
  try {
    if (node.node_type === "send_list") await sendListAndSuspend(db, run, node);
    else await sendButtonsAndSuspend(db, run, node);
    return true;
  } catch (err) {
    const reason = `${node.node_type}_failed`;
    await logEvent(db, run.id, "error", node.node_key, {
      reason,
      detail: err instanceof Error ? err.message : String(err),
    });
    await endRun(db, run.id, "failed", reason);
    return false;
  }
}

/**
 * Leave the conversation to the team: pending, with the AI paused until
 * someone resumes it, and with a notice for the assignee or the whole team.
 */
async function transferToTeam(
  db: AdminClient,
  run: Run,
  nodeKey: string | null,
  assignTo?: string,
  note?: string,
): Promise<void> {
  if (!run.conversation_id) return;
  const { data, error } = await db.rpc("transfer_flow_conversation", {
    p_account: run.account_id,
    p_conversation: run.conversation_id,
    p_target: assignTo || null,
    p_summary: note ?? null,
  });
  if (error) {
    log.error("flow.transfer_failed", { flow_run_id: run.id, error });
    await logEvent(db, run.id, "error", nodeKey, { reason: "transfer_failed" });
    return;
  }
  const userIds = (data ?? []) as string[];
  if (userIds.length) {
    await sendAccountPush({
      accountId: run.account_id,
      userIds,
      kind: "transfer",
      conversationId: run.conversation_id,
    });
  }
}

async function executeHandoff(
  db: AdminClient,
  run: Run,
  node: FlowNodeRow,
): Promise<void> {
  const cfg = node.config as { assign_to?: string; note?: string };
  await transferToTeam(db, run, node.node_key, cfg.assign_to, cfg.note);
  await logEvent(db, run.id, "handoff", node.node_key, {
    note: cfg.note ?? null,
    assigned_to: cfg.assign_to ?? null,
  });
  await endRun(db, run.id, "handed_off", "handoff_node");
}

/**
 * Resolve a condition node's subject value from DB / run state, then
 * call the pure `evaluateConditionPredicate`. Splits out so the
 * predicate itself stays unit-testable without a Supabase mock.
 *
 * Subject sources:
 *   - `var` → `flow_runs.vars[subject_key]` (captured by collect_input
 *     or http_fetch in v2).
 *   - `tag` → present iff `contact_tags(contact_id, tag_id)` exists.
 *     `subject_key` IS the tag UUID; the SELECT returns 1 row or 0.
 *   - `contact_field` → one of name/email/phone/company on `contacts`.
 */
async function evaluateConditionNode(
  db: AdminClient,
  run: Run,
  cfg: ConditionNodeConfig,
): Promise<boolean> {
  let subjectValue: string | undefined;
  if (cfg.subject === "var") {
    const v = run.vars[cfg.subject_key];
    subjectValue = typeof v === "string" ? v : v === undefined ? undefined : String(v);
  } else if (cfg.subject === "tag") {
    const { count, error } = await db
      .from("contact_tags")
      .select("contact_id", { count: "exact", head: true })
      .eq("contact_id", run.contact_id!)
      .eq("tag_id", cfg.subject_key);
    // Without this, an outage would send the customer down the wrong branch.
    if (error) throw new Error(error.message);
    // For tags, "present" really is the only meaningful test — the
    // `present`/`absent` operators are the natural fit. equals/contains
    // against a tag UUID would still work mechanically (compare its
    // existence to the value).
    subjectValue = (count ?? 0) > 0 ? cfg.subject_key : undefined;
  } else {
    const ALLOWED = ["name", "email", "phone", "company"] as const;
    type AllowedField = (typeof ALLOWED)[number];
    if (!ALLOWED.includes(cfg.subject_key as AllowedField)) {
      throw new Error(`unsupported contact_field: ${cfg.subject_key}`);
    }
    const { data, error } = await db
      .from("contacts")
      .select(cfg.subject_key)
      .eq("id", run.contact_id!)
      .eq("account_id", run.account_id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    const raw = (data as Record<string, unknown> | null)?.[cfg.subject_key];
    subjectValue = typeof raw === "string" && raw.length > 0 ? raw : undefined;
  }
  return evaluateConditionPredicate({
    operator: cfg.operator,
    subjectValue,
    configValue: cfg.value,
  });
}

/**
 * Tiny `{{vars.foo}}` interpolation. Used by send_message + collect_input
 * prompt text so a captured `name` can show up in the next prompt
 * ("Thanks {{vars.name}}, what's your email?"). Missing vars render as
 * empty string — the same behavior as the automations engine.
 */
function interpolateVars(template: string, vars: Record<string, unknown>): string {
  if (!template) return "";
  return template.replace(/\{\{vars\.([a-zA-Z0-9_]+)\}\}/g, (_, key) => {
    const v = vars[key];
    return v === undefined || v === null ? "" : String(v);
  });
}

async function endRun(
  db: AdminClient,
  runId: string,
  status: "completed" | "handed_off" | "timed_out" | "failed",
  reason: string,
): Promise<void> {
  const { error } = await db
    .from("flow_runs")
    .update({
      status,
      ended_at: new Date().toISOString(),
      end_reason: reason,
      lease_token: null,
      lease_until: null,
    })
    .eq("id", runId)
    .eq("status", "active");
  if (error) log.error("flow.run_not_closed", { flow_run_id: runId, code: reason, error });
}

// ============================================================
// The synchronous advance loop. Walks through auto-advance nodes
// until it hits one that suspends (send_buttons/send_list) or
// terminates (handoff/end). Every node is written down as the current
// one before it acts.
// ============================================================

async function advanceFromNodeKey(
  db: AdminClient,
  run: Run,
  startNodeKey: string,
  nodes: Map<string, FlowNodeRow>,
): Promise<{ outcome: "advanced" | "completed" | "handed_off" }> {
  let currentKey: string | null = startNodeKey;
  // The validator refuses loops that never wait for the customer, but flows
  // activated before it did are still running: no node sends twice without a
  // reply in between.
  const sent = new Set<string>();
  // Nodes that do not send can repeat, so the walk itself is capped too.
  for (let safety = 0; safety < 64; safety += 1) {
    if (!currentKey) {
      await logEvent(db, run.id, "error", null, {
        reason: "next_node_key was null mid-advance",
      });
      await endRun(db, run.id, "failed", "missing_next_node");
      return { outcome: "completed" };
    }
    const node: FlowNodeRow | null = nodes.get(currentKey) ?? null;
    if (!node) {
      await logEvent(db, run.id, "error", currentKey, {
        reason: "node_not_found",
      });
      await endRun(db, run.id, "failed", "node_not_found");
      return { outcome: "completed" };
    }
    if (SENDS.has(node.node_type)) {
      if (sent.has(node.node_key) || sent.size >= MAX_SENDS_PER_TURN) {
        const reason = sent.has(node.node_key) ? "loop_without_reply" : "too_many_messages";
        await logEvent(db, run.id, "error", node.node_key, { reason, sent: sent.size });
        await endRun(db, run.id, "failed", reason);
        log.error("flow.stopped", { flow_id: run.flow_id, flow_run_id: run.id, code: reason });
        return { outcome: "completed" };
      }
      sent.add(node.node_key);
    }
    if (!(await enterNode(db, run, node.node_key))) {
      // The run ended or someone else took it over: nothing may go out.
      log.warn("flow.claim_lost", { flow_run_id: run.id });
      return { outcome: "advanced" };
    }
    await logEvent(db, run.id, "node_entered", node.node_key, {
      node_type: node.node_type,
    });

    if (node.node_type === "start") {
      currentKey = (node.config as unknown as StartNodeConfig).next_node_key;
      continue;
    }
    if (node.node_type === "send_message") {
      const cfg = node.config as unknown as SendMessageNodeConfig;
      try {
        const { whatsapp_message_id } = await engineSendText({
          accountId: run.account_id,
          userId: run.user_id,
          conversationId: run.conversation_id!,
          contactId: run.contact_id!,
          text: interpolateVars(cfg.text, run.vars),
        });
        await logEvent(db, run.id, "message_sent", node.node_key, {
          node_type: "send_message",
          whatsapp_message_id,
        });
      } catch (err) {
        await logEvent(db, run.id, "error", node.node_key, {
          reason: "send_text_failed",
          detail: err instanceof Error ? err.message : String(err),
        });
        await endRun(db, run.id, "failed", "send_text_failed");
        return { outcome: "completed" };
      }
      currentKey = cfg.next_node_key;
      continue;
    }
    if (node.node_type === "send_media") {
      const cfg = node.config as unknown as SendMediaNodeConfig;
      try {
        const { whatsapp_message_id } = await engineSendMedia({
          accountId: run.account_id,
          userId: run.user_id,
          conversationId: run.conversation_id!,
          contactId: run.contact_id!,
          kind: cfg.media_type,
          link: cfg.media_url,
          caption: cfg.caption
            ? interpolateVars(cfg.caption, run.vars)
            : undefined,
          filename: cfg.filename,
        });
        await logEvent(db, run.id, "message_sent", node.node_key, {
          node_type: "send_media",
          media_type: cfg.media_type,
          whatsapp_message_id,
        });
      } catch (err) {
        await logEvent(db, run.id, "error", node.node_key, {
          reason: "send_media_failed",
          detail: err instanceof Error ? err.message : String(err),
        });
        await endRun(db, run.id, "failed", "send_media_failed");
        return { outcome: "completed" };
      }
      currentKey = cfg.next_node_key;
      continue;
    }
    if (node.node_type === "collect_input") {
      // Send the prompt and suspend. Customer's next TEXT reply will
      // wake us up via handleReplyForActiveRun's collect_input branch.
      const cfg = node.config as unknown as CollectInputNodeConfig;
      try {
        const { whatsapp_message_id } = await engineSendText({
          accountId: run.account_id,
          userId: run.user_id,
          conversationId: run.conversation_id!,
          contactId: run.contact_id!,
          text: interpolateVars(cfg.prompt_text, run.vars),
        });
        await logEvent(db, run.id, "message_sent", node.node_key, {
          node_type: "collect_input",
          whatsapp_message_id,
        });
        await rememberPrompt(db, run, whatsapp_message_id);
      } catch (err) {
        await logEvent(db, run.id, "error", node.node_key, {
          reason: "collect_input_prompt_failed",
          detail: err instanceof Error ? err.message : String(err),
        });
        await endRun(db, run.id, "failed", "collect_input_prompt_failed");
        return { outcome: "completed" };
      }
      return { outcome: "advanced" };
    }
    if (node.node_type === "condition") {
      const cfg = node.config as unknown as ConditionNodeConfig;
      let branch: "true" | "false";
      try {
        branch = (await evaluateConditionNode(db, run, cfg))
          ? "true"
          : "false";
      } catch (err) {
        await logEvent(db, run.id, "error", node.node_key, {
          reason: "condition_evaluation_failed",
          detail: err instanceof Error ? err.message : String(err),
        });
        await endRun(db, run.id, "failed", "condition_evaluation_failed");
        return { outcome: "completed" };
      }
      currentKey =
        branch === "true" ? cfg.true_next : cfg.false_next;
      await logEvent(db, run.id, "node_entered", node.node_key, {
        condition_result: branch,
        advancing_to: currentKey,
      });
      continue;
    }
    if (node.node_type === "set_tag") {
      const cfg = node.config as unknown as SetTagNodeConfig;
      try {
        if (cfg.mode === "add") {
          await addContactTagAndDispatch({
            db,
            accountId: run.account_id,
            contactId: run.contact_id!,
            tagId: cfg.tag_id,
            context: {
              conversation_id: run.conversation_id ?? undefined,
              vars: run.vars,
              // A flow always starts from an inbound message.
              commercial_intake: await isCommercialIntake(run.account_id),
            },
          });
        } else {
          await removeContactTag(db, {
            accountId: run.account_id,
            contactId: run.contact_id!,
            tagId: cfg.tag_id,
          });
        }
      } catch (err) {
        // Non-fatal — log + advance. A tag-write failure shouldn't
        // strand the customer mid-flow.
        await logEvent(db, run.id, "error", node.node_key, {
          reason: "set_tag_failed",
          detail: err instanceof Error ? err.message : String(err),
        });
      }
      currentKey = cfg.next_node_key;
      continue;
    }
    if (node.node_type === "send_buttons") {
      if (!(await sendPromptOrFail(db, run, node))) {
        return { outcome: "completed" };
      }
      return { outcome: "advanced" };
    }
    if (node.node_type === "send_list") {
      if (!(await sendPromptOrFail(db, run, node))) {
        return { outcome: "completed" };
      }
      return { outcome: "advanced" };
    }
    if (node.node_type === "handoff") {
      await executeHandoff(db, run, node);
      return { outcome: "handed_off" };
    }
    if (node.node_type === "end") {
      await logEvent(db, run.id, "completed", node.node_key);
      await endRun(db, run.id, "completed", "end_node");
      return { outcome: "completed" };
    }
    // Unknown node type — shouldn't happen given the CHECK constraint.
    await logEvent(db, run.id, "error", node.node_key, {
      reason: `unknown_node_type:${node.node_type}`,
    });
    await endRun(db, run.id, "failed", "unknown_node_type");
    return { outcome: "completed" };
  }
  // Safety break — log + fail.
  await logEvent(db, run.id, "error", currentKey, {
    reason: "advance_loop_safety_break",
  });
  await endRun(db, run.id, "failed", "advance_loop_overflow");
  return { outcome: "completed" };
}

// ============================================================
// Public entry point — the webhook calls this on every inbound.
// ============================================================

export async function dispatchInboundToFlows(
  input: DispatchInboundInput & { isFirstInboundMessage: boolean },
): Promise<DispatchInboundResult> {
  return withLogContext(
    { accountId: input.accountId, conversationId: input.conversationId, wamid: input.message.meta_message_id },
    () => dispatch(input),
  );
}

async function dispatch(
  input: DispatchInboundInput & { isFirstInboundMessage: boolean },
): Promise<DispatchInboundResult> {
  const db = supabaseAdmin();
  const { accountId, contactId, message } = input;
  let held: Run | null = null;
  try {
    const turn = await takeTurn(db, accountId, contactId);
    if (turn && "ended" in turn && message.kind === "interactive_reply") {
      // A second tap on a menu whose first tap finished the flow.
      await logEvent(db, turn.ended, "reply_received", null, {
        meta_message_id: message.meta_message_id,
        ignored: "flow_ended",
      });
      return { consumed: true, flow_run_id: turn.ended, outcome: "duplicate_inbound_ignored" };
    }
    if (turn && "run" in turn) held = turn.run;

    if (await isDuplicateInbound(db, accountId, contactId, message.meta_message_id)) {
      return { consumed: true, flow_run_id: held?.id, outcome: "duplicate_inbound_ignored" };
    }

    if (turn && "run" in turn) {
      // One SELECT for the whole flow's nodes — advance loop is now
      // in-memory. See loadAllNodes.
      const nodes = await loadAllNodes(db, turn.run.flow_id);
      // `await` so a rejection lands in the catch below.
      return await handleReplyForActiveRun(db, turn, message, nodes);
    }

    // No active run → look for a flow whose entry trigger matches.
    const flow = await findEntryFlow(db, accountId, message, input.isFirstInboundMessage);
    if (!flow || !flow.entry_node_id) {
      return { consumed: false, outcome: "no_match" };
    }
    const nodes = await loadAllNodes(db, flow.id);
    const started = await startNewRun(db, flow, input);
    if ("consumed" in started) return started;
    held = started;
    const { outcome } = await advanceFromNodeKey(db, started, flow.entry_node_id, nodes);
    return {
      consumed: true,
      flow_run_id: started.id,
      outcome: outcome === "advanced" ? "started" : outcome,
    };
  } catch (error) {
    log.error("flow.dispatch_failed", { flow_run_id: held?.id, error });
    // Once a run has the message, nothing else should answer it too.
    return { consumed: held !== null, flow_run_id: held?.id, outcome: "no_match" };
  } finally {
    if (held) await releaseTurn(db, held);
  }
}

/**
 * The node whose prompt a tap belongs to, from the message it quotes. Null
 * when WhatsApp did not say or the prompt was not stored yet.
 */
async function promptAnswered(
  db: AdminClient,
  run: Run,
  message: ParsedInbound,
): Promise<{ nodeKey: string; isLatest: boolean } | null> {
  if (message.kind !== "interactive_reply" || !run.conversation_id) return null;
  const { data: inbound, error } = await db
    .from("messages")
    .select("reply_to_message_id")
    .eq("conversation_id", run.conversation_id)
    .eq("message_id", message.meta_message_id)
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!inbound?.reply_to_message_id) return null;
  const { data: prompt, error: promptErr } = await db
    .from("messages")
    .select("message_id")
    .eq("id", inbound.reply_to_message_id)
    .maybeSingle();
  if (promptErr) throw new Error(promptErr.message);
  if (!prompt?.message_id) return null;
  const { data: event, error: eventErr } = await db
    .from("flow_run_events")
    .select("node_key")
    .eq("flow_run_id", run.id)
    .eq("event_type", "message_sent")
    .filter("payload->>whatsapp_message_id", "eq", prompt.message_id)
    .limit(1)
    .maybeSingle();
  if (eventErr) throw new Error(eventErr.message);
  if (!event?.node_key) return null;
  return {
    nodeKey: event.node_key as string,
    isLatest: inbound.reply_to_message_id === run.last_prompt_message_id,
  };
}

/**
 * Where to pick up a run whose holder died between two messages. A message
 * that may have gone out is not repeated; the rest of nodes run again.
 */
function resumeKey(node: FlowNodeRow): string | null {
  return SENDS.has(node.node_type)
    ? ((node.config as { next_node_key?: string }).next_node_key ?? null)
    : node.node_key;
}

async function handleReplyForActiveRun(
  db: AdminClient,
  { run, moved }: Turn,
  message: ParsedInbound,
  nodes: Map<string, FlowNodeRow>,
): Promise<DispatchInboundResult> {
  // Note: we intentionally do NOT persist the raw customer text. A
  // `collect_input` prompt that asks "what's your card number?" would
  // otherwise leave the PAN sitting in flow_run_events.payload forever,
  // visible to anyone with access to the runs viewer or the events
  // table. Length is enough for "did they actually reply?" debugging;
  // for the captured value itself, the `node_entered` event already
  // records `captured_key` + `captured_length` after the var is stored.
  await logEvent(db, run.id, "reply_received", run.current_node_key, {
    meta_message_id: message.meta_message_id,
    reply_kind: message.kind,
    reply_id: message.kind === "interactive_reply" ? message.reply_id : null,
    text_length: message.kind === "text" ? message.text.length : null,
  });

  if (!run.current_node_key) {
    // Defensive — a run with status='active' but no current node is
    // malformed. Fail the run rather than spin.
    await endRun(db, run.id, "failed", "active_run_missing_current_node");
    return {
      consumed: true,
      flow_run_id: run.id,
      outcome: "no_match",
    };
  }

  const currentNode = nodes.get(run.current_node_key) ?? null;
  if (!currentNode) {
    await endRun(db, run.id, "failed", "current_node_not_found");
    return { consumed: true, flow_run_id: run.id, outcome: "no_match" };
  }

  if (!WAITS_FOR_REPLY.has(currentNode.node_type)) {
    const { outcome } = await advanceFromNodeKey(db, run, resumeKey(currentNode) ?? "", nodes);
    return { consumed: true, flow_run_id: run.id, outcome };
  }

  // A tap belongs to the menu it was made on. One that waited while another
  // moved the run on is the second of two quick taps: the first one counts.
  const answered = await promptAnswered(db, run, message);
  const onAnotherMenu = answered !== null && answered.nodeKey !== currentNode.node_key;
  if (
    moved &&
    message.kind === "interactive_reply" &&
    (onAnotherMenu ||
      (answered !== null && !answered.isLatest) ||
      (answered === null && !matchReplyId(currentNode, message.reply_id)))
  ) {
    return { consumed: true, flow_run_id: run.id, outcome: "duplicate_inbound_ignored" };
  }

  // Two ways a reply can advance:
  //   1. Interactive button/list tap on a send_buttons/send_list node.
  //   2. Text reply on a collect_input node — capture into vars.
  //
  // Everything else falls through to the fallback policy below.
  let matched: string | null = null;
  if (
    message.kind === "interactive_reply" &&
    !onAnotherMenu &&
    (currentNode.node_type === "send_buttons" ||
      currentNode.node_type === "send_list")
  ) {
    matched = matchReplyId(currentNode, message.reply_id);
  } else if (
    message.kind === "text" &&
    currentNode.node_type === "collect_input"
  ) {
    const cfg = currentNode.config as unknown as CollectInputNodeConfig;
    const captured = message.text.trim();
    if (captured.length > 0 && cfg.var_key) {
      // Persist captured value + reset reprompt count atomically.
      const newVars = { ...run.vars, [cfg.var_key]: captured };
      const { error: capErr } = await db
        .from("flow_runs")
        .update({
          vars: newVars,
          reprompt_count: 0,
        })
        .eq("id", run.id);
      if (capErr) throw new Error(capErr.message);
      // Mirror the UPDATE in-memory so downstream interpolation in
      // the advance loop sees the captured var without us having to
      // re-SELECT the whole row.
      run.vars = newVars;
      run.reprompt_count = 0;
      await logEvent(db, run.id, "node_entered", currentNode.node_key, {
        captured_key: cfg.var_key,
        captured_length: captured.length,
      });
      matched = cfg.next_node_key;
    }
  }

  if (matched) {
    // Reset reprompt count on a successful match. Skip the write when
    // already 0 — the collect_input capture branch above already
    // zeroed it, and interactive-reply matches against a fresh run
    // (post-prior-reset) are also already 0. The previous re-read of
    // the whole row was needed only because we weren't mirroring the
    // capture UPDATE into the in-memory `run`; now that we do, the
    // local copy is the source of truth.
    if (run.reprompt_count !== 0) {
      const { error } = await db
        .from("flow_runs")
        .update({ reprompt_count: 0 })
        .eq("id", run.id);
      if (!error) run.reprompt_count = 0;
    }
    const outcome = await advanceFromNodeKey(db, run, matched, nodes);
    return {
      consumed: true,
      flow_run_id: run.id,
      outcome: outcome.outcome,
    };
  }

  // No match → fallback. Apply the policy.
  const policy = resolveFallbackPolicy(
    (await loadFlow(db, run.flow_id))?.fallback_policy,
  );
  const newReprompts = run.reprompt_count + 1;
  const { error: countErr } = await db
    .from("flow_runs")
    .update({ reprompt_count: newReprompts })
    .eq("id", run.id);
  // Uncounted, the same question could be repeated without end.
  if (countErr) throw new Error(countErr.message);

  const action = decideFallback({ policy, reprompt_count: newReprompts });
  await logEvent(db, run.id, "fallback_fired", run.current_node_key, {
    action: action.type,
    reprompt_count: newReprompts,
  });
  if (action.type === "ignore") {
    // Don't consume — let automations have a shot at it.
    return { consumed: false, flow_run_id: run.id, outcome: "no_match" };
  }
  if (action.type === "reprompt") {
    // Re-send the same prompt. Same node, no current_node_key change.
    if (
      currentNode.node_type === "send_buttons" ||
      currentNode.node_type === "send_list"
    ) {
      if (!(await sendPromptOrFail(db, run, currentNode))) {
        return { consumed: true, flow_run_id: run.id, outcome: "completed" };
      }
    } else if (currentNode.node_type === "collect_input") {
      // Customer typed something we couldn't accept (empty after trim,
      // or var_key missing — rare). Re-send the prompt so they try again.
      const cfg = currentNode.config as unknown as CollectInputNodeConfig;
      try {
        await engineSendText({
          accountId: run.account_id,
          userId: run.user_id,
          conversationId: run.conversation_id!,
          contactId: run.contact_id!,
          text: interpolateVars(cfg.prompt_text, run.vars),
        });
      } catch (err) {
        await logEvent(db, run.id, "error", currentNode.node_key, {
          reason: "reprompt_send_failed",
          detail: err instanceof Error ? err.message : String(err),
        });
      }
    }
    return { consumed: true, flow_run_id: run.id, outcome: "fallback_fired" };
  }
  if (action.type === "handoff") {
    await transferToTeam(db, run, run.current_node_key);
    await logEvent(db, run.id, "handoff", run.current_node_key, {
      reason: "fallback_exhausted",
    });
    await endRun(db, run.id, "handed_off", "fallback_exhausted");
    return { consumed: true, flow_run_id: run.id, outcome: "handed_off" };
  }
  // action.type === 'end'
  await endRun(db, run.id, "completed", "fallback_exhausted_end");
  return { consumed: true, flow_run_id: run.id, outcome: "completed" };
}

async function startNewRun(
  db: AdminClient,
  flow: FlowRow,
  input: DispatchInboundInput,
): Promise<Run | DispatchInboundResult> {
  // INSERT — partial unique index `idx_one_active_run_per_contact`
  // catches concurrent inserts with 23505. We catch and return as
  // consumed:true (the parallel webhook handles it).
  const { data: inserted, error: insErr } = await db
    .from("flow_runs")
    .insert({
      flow_id: flow.id,
      // Tenancy: NOT NULL post-017. The partial unique index
      // `idx_one_active_run_per_contact` is over (account_id,
      // contact_id) WHERE status='active', so two accounts sharing
      // a contact phone number each run their own flows independently.
      account_id: flow.account_id,
      // Audit: preserves the flow's author on the run row for log
      // attribution.
      user_id: flow.user_id,
      contact_id: input.contactId,
      conversation_id: input.conversationId,
      status: "active",
      current_node_key: flow.entry_node_id,
      // Born claimed: a tap on the first menu waits until it is sent.
      lease_token: crypto.randomUUID(),
      lease_until: new Date(Date.now() + LEASE_SECONDS * 1000).toISOString(),
    })
    .select("*")
    .maybeSingle();
  if (insErr) {
    // 23505 = unique_violation → another webhook is starting the run.
    if (insErr.code === "23505") {
      return { consumed: true, outcome: "duplicate_inbound_ignored" };
    }
    throw new Error(insErr.message);
  }
  const run = inserted as Run;
  await logEvent(db, run.id, "started", flow.entry_node_id, {
    flow_id: flow.id,
    trigger_type: flow.trigger_type,
    meta_message_id: input.message.meta_message_id,
  });
  // Bump the flow's execution counter — used by the builder UI to
  // surface "X runs since activation" on the flow card.
  //
  // Atomic RPC (migration 012) rather than read-modify-write: two
  // concurrent webhooks starting runs for different contacts on the
  // same flow would otherwise both read N and both write N+1, losing
  // a count. Mirrors the automations engine's use of
  // `increment_automation_execution_count` (migration 007).
  const { error: incErr } = await db.rpc("increment_flow_execution_count", {
    p_flow_id: flow.id,
  });
  if (incErr) {
    // Non-fatal — the run itself succeeded; only the counter is off.
    log.error("flow.count_failed", { flow_id: flow.id, error: incErr });
  }
  return run;
}
