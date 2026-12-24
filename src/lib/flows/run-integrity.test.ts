import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  flows: [] as Record<string, unknown>[],
  runs: [] as Record<string, unknown>[],
  events: [] as Record<string, unknown>[],
  failGetFlow: false,
  sendText: vi.fn(async () => ({ whatsapp_message_id: "wamid.text" })),
  sendButtons: vi.fn(async () => ({ whatsapp_message_id: "wamid.buttons" })),
}));

vi.mock("@/lib/db/repositories/flow.repo", () => ({
  getActiveFlowRunForContact: vi.fn(
    async (accountId: string, contactId: string) =>
      h.runs.find(
        (r) =>
          r.accountId === accountId &&
          r.contactId === contactId &&
          r.status === "active",
      ) ?? null,
  ),
  getFlowById: vi.fn(async (accountId: string, id: string) => {
    if (h.failGetFlow) throw new Error("flow read failed");
    return h.flows.find((f) => f.account_id === accountId && f.id === id) ?? null;
  }),
  listActiveFlows: vi.fn(async (accountId: string) => {
    if (h.failGetFlow) throw new Error("flow read failed");
    return h.flows.filter(
      (f) => f.account_id === accountId && f.status === "active",
    );
  }),
  hasFlowRunReplyEvent: vi.fn(async (_acc: string, _ct: string, wamid: string) =>
    h.events.some(
      (e) =>
        e.event_type === "reply_received" &&
        (e.payload as { meta_message_id?: string })?.meta_message_id === wamid,
    ),
  ),
  createFlowRun: vi.fn(
    async (accountId: string, userId: string, input: Record<string, unknown>) => {
      const doc = {
        _id: `run-${h.runs.length + 1}`,
        accountId,
        userId,
        flowId: input.flowId,
        contactId: input.contactId ?? null,
        conversationId: input.conversationId ?? null,
        status: "active",
        currentNodeKey: input.currentNodeKey ?? null,
        vars: input.vars ?? {},
        repromptCount: 0,
        transitionSeq: 0,
        startedAt: new Date(),
        lastAdvancedAt: new Date(),
        endedAt: null,
        endReason: null,
      };
      h.runs.push(doc);
      return doc;
    },
  ),
  incrementFlowExecutionCount: vi.fn(async () => {}),
  appendFlowRunEvent: vi.fn(
    async (
      _acc: string,
      flowRunId: string,
      input: { eventType: string; nodeKey?: string | null; payload?: Record<string, unknown> },
    ) => {
      h.events.push({
        flow_run_id: flowRunId,
        event_type: input.eventType,
        node_key: input.nodeKey ?? null,
        payload: input.payload ?? {},
      });
      return {};
    },
  ),
  advanceFlowRunOptimistic: vi.fn(
    async (
      accountId: string,
      runId: string,
      expectedSeq: number,
      patch: Record<string, unknown>,
    ) => {
      const r = h.runs.find((x) => x._id === runId && x.accountId === accountId);
      if (!r || r.transitionSeq !== expectedSeq) return null;
      Object.assign(r, patch, {
        lastAdvancedAt: new Date(),
        transitionSeq: expectedSeq + 1,
      });
      return { ...r };
    },
  ),
  claimFlowRunFallbackTransition: vi.fn(
    async (
      accountId: string,
      runId: string,
      fromKey: string,
      expectedSeq: number,
      patch: Record<string, unknown>,
    ) => {
      const r = h.runs.find((x) => x._id === runId && x.accountId === accountId);
      if (
        !r ||
        r.status !== "active" ||
        r.currentNodeKey !== fromKey ||
        r.transitionSeq !== expectedSeq
      ) {
        return false;
      }
      Object.assign(r, patch, { transitionSeq: expectedSeq + 1 });
      return true;
    },
  ),
  endFlowRun: vi.fn(
    async (accountId: string, runId: string, status: string, endReason: string) => {
      const r = h.runs.find((x) => x._id === runId && x.accountId === accountId);
      if (r && r.status === "active") {
        r.status = status;
        r.endedAt = new Date();
        r.endReason = endReason;
      }
    },
  ),
  markFlowRunTimedOut: vi.fn(
    async (
      accountId: string,
      runId: string,
      endReason: string,
      payload: Record<string, unknown>,
      now: Date = new Date(),
    ) => {
      const r = h.runs.find((x) => x._id === runId && x.accountId === accountId);
      if (!r || r.status !== "active") return false;
      r.status = "timed_out";
      r.endedAt = now;
      r.endReason = endReason;
      h.events.push({
        flow_run_id: runId,
        event_type: "timeout",
        node_key: null,
        payload,
      });
      return true;
    },
  ),
  setFlowRunLastPromptMessageId: vi.fn(async () => {}),
  updateFlowRunCurrentNodeKey: vi.fn(
    async (accountId: string, runId: string, oldKey: string | null, newKey: string) => {
      const r = h.runs.find((x) => x._id === runId && x.accountId === accountId);
      if (!r || r.status !== "active" || r.currentNodeKey !== oldKey) return false;
      r.currentNodeKey = newKey;
      r.lastAdvancedAt = new Date();
      return true;
    },
  ),
}));

vi.mock("@/lib/db/repositories/inbox.repo", () => ({
  getMessageByWamid: vi.fn(async () => null),
  updateConversation: vi.fn(async () => null),
}));

vi.mock("@/lib/db/repositories/contact.repo", () => ({
  addContactTagAtomic: vi.fn(async () => true),
  getContactById: vi.fn(async () => null),
  removeContactTagAtomic: vi.fn(async () => true),
}));

vi.mock("@/lib/automations/engine", () => ({
  runAutomationsForTrigger: vi.fn(async () => {}),
}));

vi.mock("./meta-send", () => ({
  engineSendText: h.sendText,
  engineSendMedia: vi.fn(async () => ({ whatsapp_message_id: "wamid.media" })),
  engineSendInteractiveButtons: h.sendButtons,
  engineSendInteractiveList: vi.fn(async () => ({
    whatsapp_message_id: "wamid.list",
  })),
}));

import { closureForActiveRun, dispatchInboundToFlows } from "./engine";
import { MAX_AUTO_ADVANCING_CHAIN, type ParsedInbound } from "./types";
import { validateFlowForActivation } from "./validate";

const HOUR = 60 * 60 * 1000;

const MENU_NODES = [
  {
    id: "mn1",
    node_key: "menu",
    node_type: "send_buttons",
    position_x: 0,
    position_y: 0,
    config: {
      text: "Pick one",
      buttons: [{ reply_id: "a", title: "A", next_node_key: "thanks" }],
    },
  },
  {
    id: "mn2",
    node_key: "thanks",
    node_type: "send_message",
    position_x: 0,
    position_y: 0,
    config: { text: "Thanks", next_node_key: "done" },
  },
  {
    id: "mn3",
    node_key: "done",
    node_type: "end",
    position_x: 0,
    position_y: 0,
    config: {},
  },
];

const GREET_NODES = [
  {
    id: "gn1",
    node_key: "greet",
    node_type: "send_message",
    position_x: 0,
    position_y: 0,
    config: { text: "Hello", next_node_key: "bye" },
  },
  {
    id: "gn2",
    node_key: "bye",
    node_type: "end",
    position_x: 0,
    position_y: 0,
    config: {},
  },
];

function menuFlow(status: string, onTimeoutHours = 24) {
  return {
    id: "flow-menu",
    account_id: "acct-1",
    user_id: "u-1",
    status,
    trigger_type: "manual",
    trigger_config: {},
    entry_node_id: "menu",
    fallback_policy: { on_timeout_hours: onTimeoutHours },
    nodes: structuredClone(MENU_NODES),
    created_at: "2026-01-01T00:00:00Z",
  };
}

const GREETING_FLOW = {
  id: "flow-greet",
  account_id: "acct-1",
  user_id: "u-1",
  status: "active",
  trigger_type: "keyword",
  trigger_config: { keywords: ["hi"] },
  entry_node_id: "greet",
  fallback_policy: {},
  nodes: structuredClone(GREET_NODES),
  created_at: "2026-01-02T00:00:00Z",
};

function activeRun(overrides: Record<string, unknown> = {}) {
  return {
    _id: "run-1",
    flowId: "flow-menu",
    accountId: "acct-1",
    userId: "u-1",
    contactId: "ct-1",
    conversationId: "cv-1",
    status: "active",
    currentNodeKey: "menu",
    transitionSeq: 0,
    vars: {},
    repromptCount: 0,
    startedAt: new Date(),
    lastAdvancedAt: new Date(),
    endedAt: null,
    endReason: null,
    ...overrides,
  };
}

function dispatch(message: ParsedInbound) {
  return dispatchInboundToFlows({
    accountId: "acct-1",
    userId: "u-1",
    contactId: "ct-1",
    conversationId: "cv-1",
    message,
    isFirstInboundMessage: false,
  });
}

const tap = (id: string): ParsedInbound => ({
  kind: "interactive_reply",
  reply_id: "a",
  reply_title: "A",
  meta_message_id: id,
});

const hi: ParsedInbound = { kind: "text", text: "hi", meta_message_id: "m-hi" };

function run(id: string) {
  return h.runs.find((r) => r._id === id)!;
}

function setup(
  flowStatus: string,
  runOverrides: Record<string, unknown> = {},
  onTimeoutHours = 24,
) {
  h.flows = [menuFlow(flowStatus, onTimeoutHours), structuredClone(GREETING_FLOW)];
  h.runs = [activeRun(runOverrides)];
  h.events = [];
}

beforeEach(() => {
  h.failGetFlow = false;
  h.sendText.mockClear();
  h.sendButtons.mockClear();
});

describe("closureForActiveRun", () => {
  const now = new Date("2026-10-16T12:00:00Z");
  const fresh = {
    current_node_key: "menu",
    last_advanced_at: "2026-10-16T11:00:00Z",
  };
  const keys = new Set(["menu"]);
  const flow = {
    status: "active" as const,
    fallback_policy: menuFlow("active").fallback_policy as never,
  };

  it("keeps a healthy run going", () => {
    expect(closureForActiveRun({ run: fresh, flow, nodeKeys: keys, now })).toBeNull();
  });

  it("cancels runs of a flow that is no longer active", () => {
    for (const status of ["draft", "archived"] as const) {
      expect(
        closureForActiveRun({ run: fresh, flow: { ...flow, status }, nodeKeys: keys, now }),
      ).toEqual({ kind: "cancel", reason: "flow_not_active" });
    }
    expect(closureForActiveRun({ run: fresh, flow: null, nodeKeys: keys, now })).toMatchObject({
      kind: "cancel",
    });
  });

  it("times out a run idle past the flow's cutoff", () => {
    const stale = { ...fresh, last_advanced_at: "2026-10-15T11:00:00Z" };
    expect(closureForActiveRun({ run: stale, flow, nodeKeys: keys, now })).toMatchObject({
      kind: "timeout",
    });
  });

  it("cancels a run whose current node was removed by an edit", () => {
    expect(
      closureForActiveRun({ run: fresh, flow, nodeKeys: new Set(["other"]), now }),
    ).toEqual({ kind: "cancel", reason: "current_node_removed" });
  });
});

describe("dispatchInboundToFlows run integrity", () => {
  it("ends a run of an archived flow and lets the inbound start a matching flow", async () => {
    setup("archived");
    const result = await dispatch(hi);
    expect(run("run-1")).toMatchObject({ status: "cancelled", endReason: "flow_not_active" });
    expect(result).toMatchObject({ consumed: true, outcome: "completed" });
    expect(h.runs.find((r) => r.flowId === "flow-greet")).toMatchObject({
      status: "completed",
    });
    expect(h.sendText).toHaveBeenCalledTimes(1);
  });

  it("does not advance a paused flow's run on a tap", async () => {
    setup("draft");
    const result = await dispatch(tap("m-1"));
    expect(run("run-1").status).toBe("cancelled");
    expect(result).toEqual({ consumed: false, outcome: "no_match" });
    expect(h.sendText).not.toHaveBeenCalled();
  });

  it("times out a stale run inline and falls through to entry triggers", async () => {
    setup("active", { lastAdvancedAt: new Date(Date.now() - 2 * HOUR) }, 1);
    const result = await dispatch(hi);
    expect(run("run-1")).toMatchObject({
      status: "timed_out",
      endReason: "timed_out_on_reply",
    });
    expect(
      h.events.filter((e) => e.event_type === "timeout" && e.flow_run_id === "run-1"),
    ).toHaveLength(1);
    expect(result).toMatchObject({ consumed: true, outcome: "completed" });
  });

  it("cancels a run whose current node no longer exists", async () => {
    setup("active", { currentNodeKey: "deleted_node" });
    const result = await dispatch(tap("m-1"));
    expect(run("run-1")).toMatchObject({
      status: "cancelled",
      endReason: "current_node_removed",
    });
    expect(result).toEqual({ consumed: false, outcome: "no_match" });
  });

  it("advances only once when two taps on the same menu arrive together", async () => {
    setup("active");
    const results = await Promise.all([dispatch(tap("m-1")), dispatch(tap("m-2"))]);
    expect(h.sendText).toHaveBeenCalledTimes(1);
    expect(results.map((r) => r.outcome).sort()).toEqual([
      "completed",
      "duplicate_inbound_ignored",
    ]);
    expect(run("run-1")).toMatchObject({ status: "completed", transitionSeq: 1 });
  });

  it("still advances a single tap normally", async () => {
    setup("active");
    const result = await dispatch(tap("m-1"));
    expect(result).toMatchObject({ consumed: true, outcome: "completed" });
    expect(h.sendText).toHaveBeenCalledTimes(1);
  });

  it("does not re-send the menu when a tap advanced the run first", async () => {
    setup("active");
    const typed: ParsedInbound = { kind: "text", text: "what?", meta_message_id: "m-typed" };
    const results = await Promise.all([dispatch(tap("m-1")), dispatch(typed)]);
    expect(h.sendButtons).not.toHaveBeenCalled();
    expect(h.sendText).toHaveBeenCalledTimes(1);
    expect(results.map((r) => r.outcome).sort()).toEqual([
      "completed",
      "duplicate_inbound_ignored",
    ]);
    expect(run("run-1")).toMatchObject({ status: "completed", endReason: "end_node" });
  });

  it("does not end a run that advanced while an exhausted fallback was deciding", async () => {
    setup("active", { repromptCount: 5 });
    h.flows[0].fallback_policy = {
      on_unknown_reply: "reprompt",
      max_reprompts: 1,
      on_exhaust: "end",
    };
    const typed: ParsedInbound = { kind: "text", text: "what?", meta_message_id: "m-typed" };
    await Promise.all([dispatch(tap("m-1")), dispatch(typed)]);
    expect(run("run-1")).toMatchObject({ status: "completed", endReason: "end_node" });
  });

  it("claims the fallback reprompt so a later stale tap loses", async () => {
    setup("active");
    const typed: ParsedInbound = { kind: "text", text: "what?", meta_message_id: "m-typed" };
    const results = await Promise.all([dispatch(typed), dispatch(tap("m-1"))]);
    expect(h.sendButtons).toHaveBeenCalledTimes(1);
    expect(h.sendText).not.toHaveBeenCalled();
    expect(results.map((r) => r.outcome).sort()).toEqual([
      "duplicate_inbound_ignored",
      "fallback_fired",
    ]);
    expect(run("run-1")).toMatchObject({
      status: "active",
      currentNodeKey: "menu",
      repromptCount: 1,
      transitionSeq: 1,
    });
  });

  it("leaves a healthy run alone when its flow cannot be read", async () => {
    setup("active");
    h.failGetFlow = true;
    const result = await dispatch(tap("m-1"));
    expect(result).toEqual({
      consumed: true,
      flow_run_id: "run-1",
      outcome: "run_error",
    });
    expect(run("run-1")).toMatchObject({
      status: "active",
      currentNodeKey: "menu",
    });
  });

  it("leaves the message to other handlers when no run exists and flows cannot be read", async () => {
    setup("active");
    h.runs = [];
    h.failGetFlow = true;
    const result = await dispatch(tap("m-1"));
    expect(result).toEqual({ consumed: false, outcome: "no_match" });
  });
});

describe("advance cap matches activation validation", () => {
  function chainNodes(autoCount: number) {
    const nodes: Record<string, unknown>[] = [
      {
        id: "n0",
        node_key: "n0",
        node_type: "start",
        position_x: 0,
        position_y: 0,
        config: { next_node_key: "n1" },
      },
    ];
    for (let i = 1; i < autoCount; i += 1) {
      nodes.push({
        id: `n${i}`,
        node_key: `n${i}`,
        node_type: "send_message",
        position_x: 0,
        position_y: 0,
        config: {
          text: `Step ${i}`,
          next_node_key: i + 1 < autoCount ? `n${i + 1}` : "bye",
        },
      });
    }
    nodes.push({
      id: "bye",
      node_key: "bye",
      node_type: "end",
      position_x: 0,
      position_y: 0,
      config: {},
    });
    return nodes;
  }

  for (const [autoCount, expectedStatus] of [
    [MAX_AUTO_ADVANCING_CHAIN, "completed"],
    [MAX_AUTO_ADVANCING_CHAIN + 1, "failed"],
  ] as const) {
    it(`runs a ${autoCount}-step chain to "${expectedStatus}" and validation agrees`, async () => {
      const nodes = chainNodes(autoCount);
      h.flows = [
        { ...structuredClone(GREETING_FLOW), entry_node_id: "n0", nodes },
      ];
      h.runs = [];
      h.events = [];
      await dispatch(hi);
      expect(h.runs[0]).toMatchObject({ status: expectedStatus });
      const errors = validateFlowForActivation(
        { ...GREETING_FLOW, name: "Greeting", entry_node_id: "n0" } as never,
        nodes as never,
      ).filter((i) => i.severity === "error");
      expect(errors.length === 0).toBe(expectedStatus === "completed");
    });
  }
});
