import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  activeRun: null as Record<string, unknown> | null,
  flows: [] as Record<string, unknown>[],
  createdRuns: [] as Record<string, unknown>[],
  events: [] as Record<string, unknown>[],
  incrementCountCalls: [] as string[],
}));

vi.mock("@/lib/db/repositories/flow.repo", () => ({
  getActiveFlowRunForContact: vi.fn(async () => h.activeRun),
  getFlowById: vi.fn(async (_acc: string, id: string) =>
    h.flows.find((f) => f.id === id) ?? null,
  ),
  listActiveFlows: vi.fn(async () =>
    h.flows.filter((f) => f.status === "active"),
  ),
  hasFlowRunReplyEvent: vi.fn(async () => false),
  createFlowRun: vi.fn(
    async (accountId: string, userId: string, input: Record<string, unknown>) => {
      const doc = {
        _id: `run-${h.createdRuns.length + 1}`,
        id: `run-${h.createdRuns.length + 1}`,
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
      };
      h.createdRuns.push(doc);
      return doc;
    },
  ),
  incrementFlowExecutionCount: vi.fn(async (_acc: string, flowId: string) => {
    h.incrementCountCalls.push(flowId);
  }),
  appendFlowRunEvent: vi.fn(
    async (_acc: string, flowRunId: string, input: Record<string, unknown>) => {
      h.events.push({ flowRunId, ...input });
      return {};
    },
  ),
  advanceFlowRunOptimistic: vi.fn(async () => ({})),
  claimFlowRunFallbackTransition: vi.fn(async () => true),
  endFlowRun: vi.fn(async () => {}),
  markFlowRunTimedOut: vi.fn(async () => true),
  setFlowRunLastPromptMessageId: vi.fn(async () => {}),
  updateFlowRunCurrentNodeKey: vi.fn(async () => true),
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

const engineSendText = vi.fn(async () => ({ whatsapp_message_id: "wamid.1" }));

vi.mock("./meta-send", () => ({
  engineSendText: (...a: unknown[]) =>
    (engineSendText as unknown as (...x: unknown[]) => unknown)(...a),
  engineSendMedia: vi.fn(async () => ({ whatsapp_message_id: "wamid.2" })),
  engineSendInteractiveButtons: vi.fn(async () => ({
    whatsapp_message_id: "wamid.3",
  })),
  engineSendInteractiveList: vi.fn(async () => ({
    whatsapp_message_id: "wamid.4",
  })),
}));

import { dispatchInboundToFlows, entryTriggerTexts } from "./engine";
import type { ParsedInbound } from "./types";

const NODES = [
  {
    id: "n1",
    node_key: "start",
    node_type: "start",
    position_x: 0,
    position_y: 0,
    config: { next_node_key: "greet" },
  },
  {
    id: "n2",
    node_key: "greet",
    node_type: "send_message",
    position_x: 0,
    position_y: 0,
    config: { text: "Looking that up…", next_node_key: "done" },
  },
  {
    id: "n3",
    node_key: "done",
    node_type: "end",
    position_x: 0,
    position_y: 0,
    config: {},
  },
];

const KEYWORD_FLOW = {
  id: "flow-1",
  account_id: "acct-1",
  user_id: "u-1",
  status: "active",
  trigger_type: "keyword",
  trigger_config: { keywords: ["order status"] },
  entry_node_id: "start",
  fallback_policy: {},
  nodes: NODES,
  created_at: "2026-01-01T00:00:00Z",
};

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

beforeEach(() => {
  h.activeRun = null;
  h.flows = [];
  h.createdRuns = [];
  h.events = [];
  h.incrementCountCalls = [];
  engineSendText.mockClear();
});

describe("entryTriggerTexts", () => {
  it("offers the typed text for a text message", () => {
    expect(
      entryTriggerTexts({
        kind: "text",
        text: "order status",
        meta_message_id: "m1",
      }),
    ).toEqual(["order status"]);
  });

  it("offers both the button title and its reply id", () => {
    expect(
      entryTriggerTexts({
        kind: "interactive_reply",
        reply_id: "btn_1",
        reply_title: "Order status",
        meta_message_id: "m1",
      }),
    ).toEqual(["Order status", "btn_1"]);
  });

  it("drops blanks and collapses a title identical to the id", () => {
    expect(
      entryTriggerTexts({
        kind: "interactive_reply",
        reply_id: "btn_1",
        reply_title: "btn_1",
        meta_message_id: "m1",
      }),
    ).toEqual(["btn_1"]);
    expect(
      entryTriggerTexts({
        kind: "interactive_reply",
        reply_id: "btn_1",
        reply_title: "   ",
        meta_message_id: "m1",
      }),
    ).toEqual(["btn_1"]);
  });
});

describe("dispatchInboundToFlows — entry triggers (#490)", () => {
  it("starts a keyword flow when the customer taps a matching button", async () => {
    h.flows = [KEYWORD_FLOW];

    const result = await dispatch({
      kind: "interactive_reply",
      reply_id: "btn_1",
      reply_title: "Order status",
      meta_message_id: "m1",
    });

    expect(result.consumed).toBe(true);
    expect(result.flow_run_id).toBe("run-1");
    expect(h.createdRuns).toHaveLength(1);
    expect(h.incrementCountCalls).toContain("flow-1");
    expect(engineSendText).toHaveBeenCalledTimes(1);
  });

  it("matches on the reply id when the visible title does not", async () => {
    h.flows = [
      { ...KEYWORD_FLOW, trigger_config: { keywords: ["order_status"] } },
    ];

    const result = await dispatch({
      kind: "interactive_reply",
      reply_id: "order_status",
      reply_title: "Where is my parcel?",
      meta_message_id: "m1",
    });

    expect(result.consumed).toBe(true);
    expect(result.flow_run_id).toBe("run-1");
    expect(h.createdRuns).toHaveLength(1);
  });

  it("still starts the same flow for the typed text (unchanged path)", async () => {
    h.flows = [KEYWORD_FLOW];

    const result = await dispatch({
      kind: "text",
      text: "order status please",
      meta_message_id: "m1",
    });

    expect(result.consumed).toBe(true);
    expect(result.flow_run_id).toBe("run-1");
    expect(h.createdRuns).toHaveLength(1);
  });

  it("leaves a non-matching tap for the automations dispatcher", async () => {
    h.flows = [KEYWORD_FLOW];

    const result = await dispatch({
      kind: "interactive_reply",
      reply_id: "btn_9",
      reply_title: "Talk to a human",
      meta_message_id: "m1",
    });

    expect(result.consumed).toBe(false);
    expect(result.outcome).toBe("no_match");
    expect(h.createdRuns).toEqual([]);
  });

  it("does not start a manual-trigger flow from a tap", async () => {
    h.flows = [{ ...KEYWORD_FLOW, trigger_type: "manual" }];

    const result = await dispatch({
      kind: "interactive_reply",
      reply_id: "btn_1",
      reply_title: "Order status",
      meta_message_id: "m1",
    });

    expect(result.consumed).toBe(false);
  });

  it("starts a first_inbound_message flow when the first inbound is a tap", async () => {
    h.flows = [
      {
        ...KEYWORD_FLOW,
        trigger_type: "first_inbound_message",
        trigger_config: {},
      },
    ];

    const result = await dispatchInboundToFlows({
      accountId: "acct-1",
      userId: "u-1",
      contactId: "ct-1",
      conversationId: "cv-1",
      message: {
        kind: "interactive_reply",
        reply_id: "btn_1",
        reply_title: "Yes, tell me more",
        meta_message_id: "m1",
      },
      isFirstInboundMessage: true,
    });

    expect(result.consumed).toBe(true);
    expect(result.flow_run_id).toBe("run-1");
    expect(h.createdRuns).toHaveLength(1);
  });
});
